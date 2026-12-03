import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    {
      error: "analysis_retired",
      message:
        "Third party asset analysis has been retired. Use the detected issues panel for evidence-backed diagnoses.",
    },
    { status: 410 },
  );
}
