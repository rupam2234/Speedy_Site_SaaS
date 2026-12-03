import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerUser } from "@/app/api/helpers/getSupabaseUser";
import { authorizeRumSite } from "@/lib/rum/siteAccess";
import { hasLiveRumEntitlement } from "@/lib/rum/entitlement";
import {
  loadAssistantSiteContext,
  summarizeDeviceIssues,
  type AssistantSiteContext,
} from "@/lib/rum/assistantContext";
import {
  answerUsesEvidence,
  composeGroundedAnswer,
  focusDeviceIssues,
  type FocusedFinding,
} from "@/lib/rum/assistantFocus";
import {
  getCachedJson,
  hashQuestion,
  isWithinRateLimit,
  normalizeQuestion,
  setCachedJson,
} from "@/lib/rum/assistantCache";
import { formatSseFrame, readSseFrames } from "@/lib/rum/assistantStream";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_QUESTION_LENGTH = 1000;
const MAX_HISTORY_TURNS = 6;

/**
 * Cloudflare spend guardrails. Every uncached answer costs one Workers AI
 * generation, so identical conversations are answered from cache.
 */
const ANSWER_CACHE_TTL_SECONDS = 60 * 10;
const SITE_QUESTION_LIMIT_PER_HOUR = 30;
const USER_QUESTION_LIMIT_PER_HOUR = 60;
// The daily ceiling bounds the total spend, which per user limits cannot.
const DAILY_GENERATION_LIMIT = 600;

type RetrievedMatch = {
  id: string;
  score: number;
  metadata: {
    kind?: string;
    siteId?: string;
    issueType?: string;
    title?: string;
    content?: string;
  };
};

type AssistantSource = {
  id: string;
  title: string;
  kind: string;
};

type AssistantAnswer = {
  answer: string;
  citations: string[];
  limitations: string[];
  sources: AssistantSource[];
};

function errorResponse(error: string, message: string, status: number) {
  return NextResponse.json({ error, message }, { status });
}

/**
 * Returns the structured performance context shown beside the chat. The
 * browser never authors these facts, it only renders what the server loaded.
 */
export async function GET(req: NextRequest) {
  const siteId = req.nextUrl.searchParams.get("site_id");
  if (typeof siteId !== "string" || !UUID_PATTERN.test(siteId)) {
    return errorResponse("invalid_request", "A valid site_id is required.", 400);
  }

  const access = await authorizeRumSite(siteId);
  if (!access.ok) {
    return errorResponse(access.error, access.message, access.status);
  }

  try {
    const entitled = await hasLiveRumEntitlement(
      access.site.siteId,
      access.site.tenantId,
      access.site.domainName,
    );
    if (!entitled) {
      return errorResponse(
        "entitlement_required",
        "A live RUM entitlement is required for issue assistance.",
        403,
      );
    }

    const context = await loadAssistantSiteContext(
      access.site.siteId,
      access.site.domainName,
    );

    return NextResponse.json(
      {
        data: {
          siteId: context.siteId,
          domainName: context.domainName,
          issueCount: context.issueCount,
          deviceIssueCount: context.deviceIssueCount,
          issues: context.issues.map((issue) => ({
            id: issue.id,
            issueType: issue.issue_type,
            status: issue.status,
            severity: issue.severity,
            confidence: issue.confidence,
            title: issue.title,
            symptom: issue.symptom,
            rootCause: issue.root_cause,
            sampleCount: issue.sample_count,
            sessionCount: issue.session_count,
            metricSummary: issue.metric_summary,
            recommendedFix: issue.recommended_fix,
            expectedImpact: issue.expected_impact,
            verificationPlan: issue.verification_plan,
            firstSeenAt: issue.first_seen_at,
            lastSeenAt: issue.last_seen_at,
          })),
          deviceSummary: summarizeDeviceIssues(context.deviceIssues),
        },
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("rum assistant context failed", {
      siteId: access.site.siteId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return errorResponse(
      "context_failed",
      "Unable to load performance context right now.",
      500,
    );
  }
}

/**
 * Opens the streamed answer from the Cloudflare Worker, which runs both the
 * Vectorize retrieval and the Workers AI generation.
 */
async function openWorkerAnswerStream(input: {
  tenantId: string;
  siteId: string;
  question: string;
  history: HistoryTurn[];
  facts: ReturnType<typeof buildAuthoritativeFacts>;
}) {
  const workerUrl = process.env.ISSUE_KNOWLEDGE_WORKER_URL;
  const assistantSecret = process.env.ISSUE_KNOWLEDGE_SECRET;
  if (!workerUrl || !assistantSecret) {
    throw new Error("The issue knowledge Worker is not configured.");
  }

  const response = await fetch(`${workerUrl.replace(/\/$/, "")}/answer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${assistantSecret}`,
    },
    body: JSON.stringify({ ...input, stream: true }),
    cache: "no-store",
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message ?? "The assistant request failed.");
  }
  if (!response.body) {
    throw new Error("The assistant request failed.");
  }
  return response.body;
}

/** Builds a Server-Sent Events response from a fixed list of frames. */
function sseResponse(frames: { event: string; data: unknown }[]) {
  const body = frames
    .map((frame) => formatSseFrame(frame.event, frame.data))
    .join("");
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Relays the Worker stream to the browser, filters the citations against the
 * sources this route supplied, and caches the finished answer.
 *
 * The deterministic finding is sent first, because it is built from the
 * measurement and needs no model. The model reply is held back until it can
 * be checked against the focused findings, so a generic reply is dropped
 * instead of being shown next to the evidence.
 */
function streamAssistantAnswer(
  workerBody: ReadableStream<Uint8Array>,
  focusedContext: AssistantSiteContext,
  answerCacheKey: string,
  findings: FocusedFinding[],
  groundedAnswer: string,
) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(formatSseFrame(event, data)));
      };

      let answerText = "";
      let modelText = "";
      let metaData: Record<string, unknown> | null = null;
      let completed = false;
      let cached = false;
      let workerError: string | null = null;

      try {
        if (groundedAnswer) {
          send("delta", { text: groundedAnswer });
          answerText += groundedAnswer;
        }

        for await (const frame of readSseFrames(workerBody)) {
          if (frame.event === "delta") {
            const text = frame.data.text;
            if (typeof text === "string" && text) {
              modelText += text;
            }
            continue;
          }
          if (frame.event === "meta") {
            metaData = frame.data as Record<string, unknown>;
            continue;
          }
          if (frame.event === "error") {
            const message = frame.data.message;
            workerError =
              typeof message === "string"
                ? message
                : "Unable to answer this question right now.";
            continue;
          }
          if (frame.event === "done") {
            completed = true;
            cached = frame.data.cached === true;
          }
        }

        const limitations = ((metaData?.limitations as string[]) ?? []).slice();
        const prose = modelText.trim();

        if (workerError) {
          if (groundedAnswer) {
            limitations.push(
              `The generated commentary could not be produced: ${workerError}`,
            );
          } else {
            send("error", { message: workerError });
          }
        } else if (prose) {
          const isGrounded =
            findings.length === 0 || answerUsesEvidence(prose, findings);
          if (isGrounded) {
            const separator = answerText ? "\n\n" : "";
            send("delta", { text: `${separator}${prose}` });
            answerText += `${separator}${prose}`;
          } else {
            limitations.push(
              "The generated commentary did not name a measured page or value, so only the measured finding is shown.",
            );
          }
        }

        const matches = Array.isArray(metaData?.matches)
          ? (metaData!.matches as RetrievedMatch[])
          : [];
        const allowedCitationIds = new Set([
          ...focusedContext.issues.map((issue) => `issue:${issue.id}`),
          ...matches.map((match) => match.id),
        ]);
        const citations = ((metaData?.citations as string[]) ?? []).filter(
          (citation) => allowedCitationIds.has(citation),
        );
        const sources: AssistantSource[] = [
          ...focusedContext.issues.map((issue) => ({
            id: `issue:${issue.id}`,
            title: issue.title,
            kind: "issue",
          })),
          ...matches.map((match) => ({
            id: match.id,
            title: match.metadata.title ?? "Remediation reference",
            kind: match.metadata.kind ?? "reference",
          })),
        ];

        send("meta", { citations, limitations, sources });
        send("done", { cached });

        if (completed && answerText) {
          await setCachedJson(
            answerCacheKey,
            { answer: answerText, citations, limitations, sources },
            ANSWER_CACHE_TTL_SECONDS,
          );
        }
      } catch (error) {
        console.error("rum assistant stream failed", {
          error: error instanceof Error ? error.message : "Unknown error",
        });
        send("error", { message: "Unable to answer this question right now." });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Builds the bounded, authoritative fact block the model is allowed to use.
 * Only the findings the question is about are sent, so the row for the page
 * the customer named cannot be pushed out of the prompt by a size limit.
 */
function buildAuthoritativeFacts(
  context: AssistantSiteContext,
  findings: FocusedFinding[],
) {
  return {
    siteId: context.siteId,
    domain: context.domainName,
    publishedIssueCount: context.issueCount,
    deviceIssueCount: context.deviceIssueCount,
    publishedIssues: context.issues.map((issue) => ({
      id: issue.id,
      issueType: issue.issue_type,
      status: issue.status,
      severity: issue.severity,
      confidence: issue.confidence,
      title: issue.title,
      symptom: issue.symptom,
      rootCause: issue.root_cause,
      affectedScope: issue.affected_scope,
      sampleCount: issue.sample_count,
      sessionCount: issue.session_count,
      metricSummary: issue.metric_summary,
      recommendedFix: issue.recommended_fix,
      expectedImpact: issue.expected_impact,
      verificationPlan: issue.verification_plan,
      periodStart: issue.first_seen_at,
      periodEnd: issue.last_seen_at,
    })),
    findings: findings.map((finding) => finding.line),
    deviceIssues: findings.map(({ issue }) => ({
      device: issue.device,
      metric: issue.metric,
      scope: issue.summary ? "device" : "element",
      title: issue.title,
      page: issue.page,
      asset: issue.asset,
      measurement: issue.valueLabel,
      rating: issue.rating,
      evidence: issue.details,
    })),
  };
}

type HistoryTurn = { role: string; content: string };

/** Optional issue focus narrows the authoritative facts to a single issue. */
function parseIssueFocus(value: unknown): string | null {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) return null;
  return value;
}

function parseHistory(value: unknown): HistoryTurn[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (turn: unknown) =>
        turn &&
        typeof turn === "object" &&
        typeof (turn as { role?: unknown }).role === "string" &&
        typeof (turn as { content?: unknown }).content === "string",
    )
    .slice(-MAX_HISTORY_TURNS) as HistoryTurn[];
}

export async function POST(req: NextRequest) {
  const requestBody = await req.json().catch(() => null);
  const siteId = requestBody?.site_id;
  const question = requestBody?.question;
  const history = parseHistory(requestBody?.history);
  const issueFocus = parseIssueFocus(requestBody?.issue_id);

  if (
    typeof siteId !== "string" ||
    !UUID_PATTERN.test(siteId) ||
    typeof question !== "string" ||
    question.trim().length < 3 ||
    question.length > MAX_QUESTION_LENGTH
  ) {
    return errorResponse(
      "invalid_request",
      "A valid site_id and question are required.",
      400,
    );
  }

  const access = await authorizeRumSite(siteId);
  if (!access.ok) {
    return errorResponse(access.error, access.message, access.status);
  }

  try {
    const entitled = await hasLiveRumEntitlement(
      access.site.siteId,
      access.site.tenantId,
      access.site.domainName,
    );
    if (!entitled) {
      return errorResponse(
        "entitlement_required",
        "A live RUM entitlement is required for issue assistance.",
        403,
      );
    }

    // A cached answer costs nothing, so it must not consume the rate limit.
    const normalizedQuestion = normalizeQuestion(question);
    const answerCacheKey = `assistant:answer:${access.site.siteId}:${issueFocus ?? "site"}:${hashQuestion(
      `${normalizedQuestion}|${JSON.stringify(history)}`,
    )}`;
    const cachedAnswer = await getCachedJson<AssistantAnswer>(answerCacheKey);
    if (cachedAnswer) {
      return sseResponse([
        { event: "delta", data: { text: cachedAnswer.answer } },
        {
          event: "meta",
          data: {
            citations: cachedAnswer.citations,
            limitations: cachedAnswer.limitations,
            sources: cachedAnswer.sources,
          },
        },
        { event: "done", data: { cached: true } },
      ]);
    }

    const siteAllowed = await isWithinRateLimit(
      `assistant:site:${access.site.siteId}`,
      SITE_QUESTION_LIMIT_PER_HOUR,
      60 * 60,
    );
    if (!siteAllowed) {
      return errorResponse(
        "rate_limited",
        "You have reached the hourly question limit for this site. Try again later.",
        429,
      );
    }

    const { user } = await getSupabaseServerUser();
    if (user) {
      const userAllowed = await isWithinRateLimit(
        `assistant:user:${user.id}`,
        USER_QUESTION_LIMIT_PER_HOUR,
        60 * 60,
      );
      if (!userAllowed) {
        return errorResponse(
          "rate_limited",
          "You have reached the hourly question limit. Try again later.",
          429,
        );
      }
    }

    // The daily ceiling bounds the total spend, which per user limits cannot.
    const budgetAllowed = await isWithinRateLimit(
      "assistant:budget:day",
      DAILY_GENERATION_LIMIT,
      60 * 60 * 24,
    );
    if (!budgetAllowed) {
      return errorResponse(
        "capacity_exceeded",
        "The assistant is at its daily capacity. Please try again later.",
        503,
      );
    }

    const context = await loadAssistantSiteContext(
      access.site.siteId,
      access.site.domainName,
    );
    const focusedContext: AssistantSiteContext = issueFocus
      ? {
          ...context,
          issues: context.issues.filter((issue) => issue.id === issueFocus),
        }
      : context;

    // The question decides which findings are in scope, so the row for the
    // page the customer named is always the first one the model sees.
    const findings = focusDeviceIssues(question, focusedContext.deviceIssues);
    const groundedAnswer = composeGroundedAnswer(findings, question);

    const workerBody = await openWorkerAnswerStream({
      tenantId: access.site.tenantId,
      siteId: access.site.siteId,
      question: question.trim(),
      history,
      facts: buildAuthoritativeFacts(focusedContext, findings),
    });

    return streamAssistantAnswer(
      workerBody,
      focusedContext,
      answerCacheKey,
      findings,
      groundedAnswer,
    );
  } catch (error) {
    console.error("rum assistant failed", {
      siteId: access.site.siteId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return errorResponse(
      "assistant_failed",
      "Unable to answer this question right now.",
      500,
    );
  }
}



