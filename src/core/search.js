// 关卡搜索：日文、中文关键词都能搜到。
// 两边都先“归一”再比较：全角转半角、大写转小写、平假名转片假名、日文汉字转简体字（对照表来自数据里的 charMap）。
export function makeNormalizer(charMap = '') {
  const m = new Map();
  const chars = [...charMap];
  for (let i = 0; i + 1 < chars.length; i += 2) m.set(chars[i], chars[i + 1]);
  return (text) => {
    let out = '';
    for (const ch of String(text ?? '').normalize('NFKC').toLowerCase()) {
      const c = ch.codePointAt(0);
      if (c >= 0x3041 && c <= 0x3096) out += String.fromCodePoint(c + 0x60); // 平假名 → 片假名
      else out += m.get(ch) ?? ch;
    }
    return out.replace(/[\s・·･〔〕（）()「」『』【】\-ー－~～!！?？,，.。:：、]/g, '');
  };
}

// 关键词按空格分开，每个都要出现
export function matchAll(normText, normWords) {
  return normWords.every((w) => normText.includes(w));
}
