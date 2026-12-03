import type { DeviceIssue, DeviceKey } from "@/lib/rum/deviceIssues";

export type FocusedFinding = {
  issue: DeviceIssue;
  score: number;
  line: string;
  step: string;
};

/** Rows kept for the model. The focused rows are never dropped for size. */
export const MAX_FOCUSED_FINDINGS = 14;

/** Rows shown in the answer. More than this is noise for one question. */
export const MAX_ANSWER_FINDINGS = 3;

const DEVICE_LABELS: Record<DeviceKey, string> = {
  desktop: "Desktop",
  mobile: "Mobile",
  tablet: "Tablet",
};

const METRIC_KEYWORDS: Record<string, string[]> = {
  LCP: ["lcp", "largest contentful", "largest-contentful", "paint", "loading"],
  CLS: ["cls", "layout shift", "shift", "jump", "moving"],
  INP: ["inp", "interaction", "click", "tap", "responsive", "latency"],
  TTFB: [
    "ttfb",
    "server response",
    "response time",
    "slow response",
    "server time",
    "first byte",
  ],
};

const DEVICE_KEYWORDS: Record<DeviceKey, string[]> = {
  desktop: ["desktop", "pc", "computer", "laptop"],
  mobile: ["mobile", "phone", "smartphone", "android", "ios"],
  tablet: ["tablet", "ipad"],
};

const PAGE_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "your",
  "what",
  "why",
  "how",
  "does",
  "are",
  "you",
  "page",
  "post",
]);

function normalize(value: string): string {
  return value.toLowerCase().replace(/\s+/g, "");
}

/** Significant words from a page slug, used to match a loose reference. */
function pageTokens(page: string): string[] {
  const slug = page.split("/").filter(Boolean).pop() ?? "";
  return slug
    .split(/[^a-z0-9]+/i)
    .filter(
      (token) => token.length >= 4 && !PAGE_STOPWORDS.has(token.toLowerCase()),
    )
    .map((token) => token.toLowerCase());
}

function tokenMatches(token: string, text: string): boolean {
  return token.length >= 6 ? text.includes(token.slice(0, 4)) : text.includes(token);
}

/**
 * Scores how strongly a question refers to a page. An exact path wins, then a
 * loose reference such as "the bird feeder review page".
 */
export function pageMatchScore(question: string, page: string | null): number {
  if (!page || page.length < 3) return 0;
  const text = question.toLowerCase();
  if (text.includes(page.toLowerCase())) return 100;

  const slug = page.split("/").filter(Boolean).pop();
  if (!slug) return 0;
  if (text.includes(slug.toLowerCase())) return 95;

  const stem = slug.replace(/\.[a-z0-9]+$/i, "");
  if (stem.length > 3 && text.includes(stem.toLowerCase())) return 90;

  const tokens = pageTokens(page);
  if (tokens.length < 2) return 0;
  const hits = tokens.filter((token) => tokenMatches(token, text)).length;
  if (hits < 2) return 0;
  return Math.min(85, 55 + hits * 10);
}

/**
 * Ranks a finding against the question. A named page dominates, then the
 * metric and the device, then how bad the finding is.
 */
export function scoreIssue(question: string, issue: DeviceIssue): number {
  const text = question.toLowerCase();
  let score = 0;

  score += pageMatchScore(question, issue.page);
  const metricWords = METRIC_KEYWORDS[issue.metric] ?? [];
  if (metricWords.some((word) => text.includes(word))) score += 25;

  const deviceWords = DEVICE_KEYWORDS[issue.device] ?? [];
  if (deviceWords.some((word) => text.includes(word))) score += 20;

  if (issue.rating === "poor") score += 8;
  else if (issue.rating === "needs-improvement") score += 4;

  score += Math.min(6, (issue.value ?? 0) / 1000);
  return score;
}

/** One compact line that carries the page, the element and the numbers. */
export function describeIssue(issue: DeviceIssue): string {
  const parts = [
    `${issue.metric} on ${issue.device}`,
    issue.page ? `page ${issue.page}` : "site wide",
  ];
  if (issue.asset && issue.asset.type !== "page" && issue.asset.type !== "other") {
    parts.push(`${issue.asset.type} ${issue.asset.label}`);
  }
  parts.push(...issue.details.map((detail) => `${detail.label} ${detail.value}`));
  return parts.join(" | ");
}

/**
 * The fixes that belong in the answer. The primary fix and the remeasure step
 * are always kept, so a finding always says how to verify the change.
 */
function selectedFixes(issue: DeviceIssue): string[] {
  if (issue.fixes.length === 0) return [];
  if (issue.fixes.length <= 2) return issue.fixes;
  return [issue.fixes[0], issue.fixes[1], issue.fixes[issue.fixes.length - 1]];
}

/** The deterministic sentence the customer reads, built from the measurement. */
export function composeStep(issue: DeviceIssue): string {
  const where = issue.summary
    ? " across the site"
    : issue.page
      ? ` on ${issue.page}`
      : " across the site";
  const element =
    issue.asset && issue.asset.type !== "page" && issue.asset.type !== "other"
      ? `, element ${issue.asset.label}`
      : "";
  const evidence = issue.details
    .map((detail) => `${detail.label} ${detail.value}`)
    .join(", ");
  const fixes = selectedFixes(issue);

  return `${DEVICE_LABELS[issue.device]} ${issue.metric}${where}${element} is ${issue.valueLabel}. ${evidence}. Fix: ${fixes.join("; ")}`;
}


/**
 * Selects the findings a question is about. The worst row of every device and
 * metric is always kept, so a broad question still gets the site wide picture.
 */
export function focusDeviceIssues(
  question: string,
  groups: Record<DeviceKey, DeviceIssue[]>,
): FocusedFinding[] {
  const all = Object.values(groups).flat();
  if (all.length === 0) return [];

  const ranked = all
    .map((issue) => ({ issue, score: scoreIssue(question, issue) }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        (right.issue.value ?? 0) - (left.issue.value ?? 0),
    );

  const selected: Array<{ issue: DeviceIssue; score: number }> = [];
  const covered = new Set<string>();

  for (const entry of ranked) {
    const key = `${entry.issue.device}:${entry.issue.metric}`;
    if (covered.has(key)) continue;
    covered.add(key);
    selected.push(entry);
  }

  for (const entry of ranked) {
    if (selected.length >= MAX_FOCUSED_FINDINGS) break;
    if (selected.some((item) => item.issue.id === entry.issue.id)) continue;
    selected.push(entry);
  }

  return selected
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_FOCUSED_FINDINGS)
    .map((entry) => ({
      issue: entry.issue,
      score: entry.score,
      line: describeIssue(entry.issue),
      step: composeStep(entry.issue),
    }));
}

/**
 * Picks the rows shown in the answer. A question that names a page is answered
 * with that page only, otherwise the worst rows are kept and the metrics are
 * kept apart so the answer covers more than one problem.
 */
export function pickAnswerFindings(
  findings: FocusedFinding[],
  question = "",
): FocusedFinding[] {
  const pageScore = Math.max(
    ...findings.map((finding) => pageMatchScore(question, finding.issue.page)),
    0,
  );
  const scoped =
    pageScore >= 90
      ? findings.filter(
          (finding) => pageMatchScore(question, finding.issue.page) >= 90,
        )
      : findings;

  const picked: FocusedFinding[] = [];
  const used = new Set<string>();

  for (const finding of scoped) {
    if (picked.length >= MAX_ANSWER_FINDINGS) break;
    const key = `${finding.issue.device}:${finding.issue.metric}`;
    if (used.has(key)) continue;
    used.add(key);
    picked.push(finding);
  }

  for (const finding of scoped) {
    if (picked.length >= MAX_ANSWER_FINDINGS) break;
    if (picked.some((item) => item.issue.id === finding.issue.id)) continue;
    if (picked.some((item) => item.issue.metric === finding.issue.metric)) continue;
    picked.push(finding);
  }

  return picked;
}

/**
 * True when a reply names a measured value or an element from the focused
 * findings. A page name alone is not enough, because a reply can copy the page
 * from the question without using the site's evidence.
 */
export function answerUsesEvidence(
  answer: string,
  findings: FocusedFinding[],
): boolean {
  if (findings.length === 0) return false;
  const text = answer.toLowerCase();
  const compact = normalize(answer);

  return findings.some((finding) => {
    const issue = finding.issue;

    const label = issue.asset?.label?.toLowerCase();
    if (label && label.length > 4 && text.includes(label)) return true;

    const value = issue.valueLabel;
    if (value && compact.includes(normalize(value))) return true;

    return issue.details.some((detail) => {
      const detailValue = detail.value.trim();
      return (
        detailValue.length > 1 &&
        detailValue !== "--" &&
        compact.includes(normalize(detailValue))
      );
    });
  });
}

/** The deterministic answer block, built without the model. */
export function composeGroundedAnswer(
  findings: FocusedFinding[],
  question = "",
): string {
  const picked = pickAnswerFindings(findings, question);
  return picked
    .map((finding, index) => `${index + 1}. ${finding.step}`)
    .join("\n\n");
}
