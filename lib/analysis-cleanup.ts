export function cleanAnalysisText(value: string) {
  const normalized = value.replace(/\r\n?/g, "\n").trim();
  const toolMarkup = normalized.search(/<\/?(?:summary|parameter|tool_use|function|arguments|json|analysis)\b/i);
  return (toolMarkup >= 0 ? normalized.slice(0, toolMarkup) : normalized)
    .replace(/```(?:json)?/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

// The model sometimes writes placeholders such as "<UNKNOWN>" instead of leaving a date empty.
export function cleanDate(value: unknown) {
  if (typeof value !== "string" || /<\s*unknown\s*>|^\s*(?:unknown|미정|없음|n\/a)\s*$/i.test(value)) return "";
  return cleanAnalysisText(value).slice(0, 40);
}

// Without schema enforcement the model occasionally serialises later fields as
// `<parameter name="...">` text inside the summary. Recover those fields before
// cleanAnalysisText strips the markup, so the Notion page keeps the content.
export function recoverLeakedFields(input: Record<string, unknown>) {
  const summary = typeof input.summary === "string" ? input.summary : "";
  if (!summary.includes("<parameter name=")) return input;
  const recovered: Record<string, unknown> = { ...input };
  const pattern = /<parameter name="(\w+)">([\s\S]*?)(?=<\/parameter>|<parameter name=|$)/g;
  for (const [, key, raw] of summary.matchAll(pattern)) {
    const current = recovered[key];
    if (current !== undefined && current !== "" && !(Array.isArray(current) && current.length === 0)) continue;
    const text = raw.replace(/(?:<\/\w+>\s*)+$/, "").trim();
    try {
      recovered[key] = JSON.parse(text);
    } catch {
      recovered[key] = text;
    }
  }
  return recovered;
}
