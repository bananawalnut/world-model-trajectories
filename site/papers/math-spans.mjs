// Offsets are UTF-16 indices into the original source, including delimiters.
export function mathSpans(text) {
  const pattern = /(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$([^$]+?)(?<!\\)\$/g;
  return Array.from(text.matchAll(pattern), match => {
    const tex = match[1] ?? match[2] ?? match[3] ?? match[4];
    const display = match[1] !== undefined || match[2] !== undefined;
    return {start:match.index,end:match.index+match[0].length,bodyStart:match.index+(match[4]===undefined?2:1),tex,display};
  });
}
