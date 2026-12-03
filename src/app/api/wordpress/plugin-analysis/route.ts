import {
  PluginAnalysis,
  WPplugins,
} from "@/app/(dashboard)/dashboard/wordpress-plugin-analysis/types";
import { NextRequest, NextResponse } from "next/server";

interface Props {
  domain: string;
  key: string;
}

export async function POST(req: NextRequest) {
  const { domain, key }: Props = await req.json();

  if (!domain || !key) {
    return NextResponse.json({ message: "Bad request" }, { status: 400 });
  }

  try {
    const response = await fetch(
      `https://${domain}/wp-json/speedy-site/v1/plugins?key=${key}`,
      {
        method: "GET",
      },
    );

    // WordPress can answer with HTML (plugin missing, WAF block), so the body
    // is parsed defensively.
    const raw = await response.text();
    let data: any = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      throw new Error("Unable to get data");
    }

    const pluginList = (data?.plugins ?? []).map((p: WPplugins) => ({
      name: p.name,
      version: p.version,
      description: p.description || "",
      status: "active",
      author: "",
      plugin_url: "",
    }));

    if (pluginList.length === 0) {
      return NextResponse.json(
        { message: "No plugins found", data: [] },
        { status: 200 },
      );
    }

    const workerUrl = process.env.ISSUE_KNOWLEDGE_WORKER_URL;
    const assistantSecret = process.env.ISSUE_KNOWLEDGE_SECRET;
    if (!workerUrl || !assistantSecret) {
      return NextResponse.json(
        { message: "Plugin analysis is not configured." },
        { status: 503 },
      );
    }

    // The Cloudflare Worker runs the analysis on Workers AI, so no third party
    // inference provider is involved.
    const aiResponse = await fetch(
      `${workerUrl.replace(/\/$/, "")}/analyze-plugins`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${assistantSecret}`,
        },
        body: JSON.stringify({
          plugins: pluginList.map(
            (plugin: { name: string; description: string }) => ({
              name: plugin.name,
              description: plugin.description,
            }),
          ),
        }),
        cache: "no-store",
      },
    );

    const body = await aiResponse.json().catch(() => null);
    if (!aiResponse.ok) {
      throw new Error(body?.message ?? "The plugin analysis failed.");
    }

    const result = (body?.results ?? []) as PluginAnalysis[];
    if (result.length === 0) {
      throw new Error(body?.error ?? "The plugin analysis could not be parsed.");
    }

    const ranked = result
      .sort((a, b) => b.impactScore - a.impactScore)
      .map((entry) => ({ ...entry, isExternal: true }));

    return NextResponse.json({ result: ranked }, { status: 200 });
  } catch (error: any) {
    return NextResponse.json(
      { message: error.message ?? "Unexpacted Error" },
      { status: 500 },
    );
  }
}
