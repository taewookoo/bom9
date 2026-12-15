export type Segment = { start: number; text: string };

// Browser recognition gives no pause information, so a paragraph breaks when
// the next phrase starts well after the previous one or the paragraph runs long.
const PAUSE_SECONDS = 8;
const PARAGRAPH_SECONDS = 45;

export function formatClock(seconds: number) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

export function paragraphsOf(segments: Segment[]) {
  const paragraphs: Segment[] = [];
  let previous = -Infinity;
  for (const segment of segments) {
    const text = segment.text.trim();
    if (!text) continue;
    const current = paragraphs[paragraphs.length - 1];
    if (current && segment.start - previous < PAUSE_SECONDS && segment.start - current.start < PARAGRAPH_SECONDS) {
      current.text = `${current.text} ${text}`;
    } else {
      paragraphs.push({ start: segment.start, text });
    }
    previous = segment.start;
  }
  return paragraphs;
}

export function transcriptText(segments: Segment[]) {
  return paragraphsOf(segments).map((paragraph) => `[${formatClock(paragraph.start)}] ${paragraph.text}`).join("\n\n");
}
