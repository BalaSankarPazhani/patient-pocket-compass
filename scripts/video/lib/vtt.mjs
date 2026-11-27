// SRT → WebVTT for the in-app videos (spec 12 A7). Node built-ins only; tested beside this file.

/** The same cues as WebVTT: a header, "." for "," in times, cue numbers dropped. */
export function srtToVtt(srt) {
  const blocks = srt
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n{2,}/);
  const cues = blocks.flatMap((block) => {
    const lines = block.split("\n");
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) return [];
    const time = lines[i].replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2").trim();
    const text = lines
      .slice(i + 1)
      .join("\n")
      .trim();
    return text ? [`${time}\n${text}`] : [];
  });
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}
