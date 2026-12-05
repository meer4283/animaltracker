/**
 * Small Markdown renderer for AI chat (no native code, no dependency).
 * Blocks: headings, paragraphs, "-"/"*" and "1." lists (nested by indent),
 * > quotes, ``` code, tables, --- rules. Inline: **bold**, *italic*, _italic_,
 * ~~strike~~, `code`, [links](https://…). Right-to-left text (Urdu) is kept.
 */
import React from 'react';
import { Linking, Platform, Pressable, ScrollView, Text, TextStyle, View } from 'react-native';
import { MIcon } from './Icon';
import { colors, spacing } from '../theme';

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

// ------------------------------------------------------------------ parsing
type Block =
  | { t: 'h'; level: number; text: string }
  | { t: 'p'; text: string }
  | { t: 'li'; ordered: boolean; n: number; depth: number; text: string }
  | { t: 'quote'; text: string }
  | { t: 'code'; text: string }
  | { t: 'table'; head: string[]; rows: string[][] }
  | { t: 'hr' };

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isTableSep = (line?: string) => !!line && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: 'p', text: para.join('\n') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m: RegExpMatchArray | null;
    if (/^\s*```/.test(line)) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) body.push(lines[i]);
      out.push({ t: 'code', text: body.join('\n') });
    } else if (!line.trim()) {
      flush();
    } else if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/))) {
      flush();
      out.push({ t: 'h', level: m[1].length, text: m[2] });
    } else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push({ t: 'hr' });
    } else if (line.includes('|') && isTableSep(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]));
      i--;
      out.push({ t: 'table', head, rows });
    } else if ((m = line.match(/^(\s*)([-*+]|(\d{1,3})[.)])\s+(.*)$/))) {
      flush();
      out.push({ t: 'li', ordered: !!m[3], n: Number(m[3] || 0), depth: Math.min(3, Math.floor(m[1].replace(/\t/g, '  ').length / 2)), text: m[4] });
    } else if ((m = line.match(/^\s*>\s?(.*)$/))) {
      flush();
      const prev = out[out.length - 1];
      if (prev?.t === 'quote') prev.text += `\n${m[1]}`;
      else out.push({ t: 'quote', text: m[1] });
    } else {
      // A wrapped line right after a list item continues that item.
      const prev = out[out.length - 1];
      if (!para.length && prev?.t === 'li' && /^\s{2,}\S/.test(line)) prev.text += ` ${line.trim()}`;
      else para.push(line);
    }
  }
  flush();
  return out;
}

type Span = { text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; href?: string };

const INLINE: { re: RegExp; make: (m: RegExpExecArray, s: Omit<Span, 'text'>) => Span[] }[] = [
  { re: /`([^`\n]+)`/, make: (m, s) => [{ ...s, text: m[1], code: true }] },
  { re: /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/, make: (m, s) => inline(m[1], { ...s, href: m[2] }) },
  { re: /\*\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*\*/, make: (m, s) => inline(m[1], { ...s, bold: true, italic: true }) },
  { re: /(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\1/, make: (m, s) => inline(m[2], { ...s, bold: true }) },
  { re: /~~(?=\S)([\s\S]+?)(?<=\S)~~/, make: (m, s) => inline(m[1], { ...s, strike: true }) },
  { re: /(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\w*])/, make: (m, s) => inline(m[1], { ...s, italic: true }) },
  { re: /(?<![\w_])_(?=[^\s_])([^_\n]+?)(?<=\S)_(?![\w_])/, make: (m, s) => inline(m[1], { ...s, italic: true }) },
  { re: /https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"]/, make: (m, s) => [{ ...s, text: m[0], href: m[0] }] },
];

/** Inline Markdown to styled spans. Earliest match wins; nested styles recurse. */
export function inline(src: string, style: Omit<Span, 'text'> = {}): Span[] {
  const out: Span[] = [];
  let rest = src;
  while (rest) {
    let best: { i: number; m: RegExpExecArray; rule: (typeof INLINE)[number] } | null = null;
    for (const rule of INLINE) {
      const m = rule.re.exec(rest);
      if (m && (!best || m.index < best.i)) best = { i: m.index, m, rule };
    }
    if (!best) {
      out.push({ ...style, text: rest });
      break;
    }
    if (best.i > 0) out.push({ ...style, text: rest.slice(0, best.i) });
    out.push(...best.rule.make(best.m, style));
    rest = rest.slice(best.i + best.m[0].length);
  }
  return out;
}

/** Markdown to plain text, for previews ("last message") and copy. */
export function markdownToPlain(src: string): string {
  return parseMarkdown(src)
    .map((b) => {
      if (b.t === 'hr') return '';
      if (b.t === 'table') return [b.head, ...b.rows].map((r) => r.map((c) => plainInline(c)).join(', ')).join('\n');
      if (b.t === 'code') return b.text;
      const text = plainInline(b.text);
      return b.t === 'li' ? `${b.ordered ? `${b.n}.` : '•'} ${text}` : text;
    })
    .filter(Boolean)
    .join('\n');
}
const plainInline = (s: string) => inline(s).map((x) => x.text).join('');

// ------------------------------------------------------------------ rendering
export function Markdown({
  text, color = colors.text, fontSize = 15, lineHeight = 22, rtl = false, inverted = false,
}: { text: string; color?: string; fontSize?: number; lineHeight?: number; rtl?: boolean; inverted?: boolean }) {
  const blocks = parseMarkdown(text);
  const dir: TextStyle = { writingDirection: rtl ? 'rtl' : 'ltr', textAlign: rtl ? 'right' : 'left' };
  const base: TextStyle = { color, fontSize, lineHeight, ...dir };
  const subtle = inverted ? 'rgba(255,255,255,0.14)' : colors.soft;
  const rule = inverted ? 'rgba(255,255,255,0.25)' : colors.border;

  const Inline = ({ src, style }: { src: string; style?: TextStyle }) => (
    <Text selectable style={[base, style]}>
      {inline(src).map((s, k) => (
        <Text
          key={k}
          onPress={s.href ? () => Linking.openURL(s.href!).catch(() => {}) : undefined}
          style={{
            fontWeight: s.bold ? '700' : undefined,
            fontStyle: s.italic ? 'italic' : undefined,
            textDecorationLine: s.href ? 'underline' : s.strike ? 'line-through' : undefined,
            fontFamily: s.code ? MONO : undefined,
            fontSize: s.code ? fontSize - 1 : undefined,
            backgroundColor: s.code ? subtle : undefined,
            color: s.href && !inverted ? colors.info : undefined,
          }}
        >
          {s.code ? ` ${s.text} ` : s.text}
        </Text>
      ))}
    </Text>
  );

  return (
    <View>
      {blocks.map((b, i) => {
        const gap = { marginTop: i === 0 ? 0 : b.t === 'li' && blocks[i - 1]?.t === 'li' ? 4 : spacing.sm };
        switch (b.t) {
          case 'h':
            return (
              <View key={i} style={[gap, b.level <= 2 && i > 0 && { marginTop: spacing.md }]}>
                <Inline src={b.text} style={{ fontWeight: '700', fontSize: fontSize + Math.max(0, 5 - b.level), lineHeight: lineHeight + Math.max(0, 4 - b.level) }} />
              </View>
            );
          case 'p':
            return <View key={i} style={gap}><Inline src={b.text} /></View>;
          case 'li':
            return (
              <View key={i} style={[gap, { flexDirection: rtl ? 'row-reverse' : 'row', [rtl ? 'paddingRight' : 'paddingLeft']: b.depth * 16 }]}>
                <Text style={[base, { width: b.ordered ? 24 : 16, fontWeight: b.ordered ? '700' : undefined, textAlign: rtl ? 'left' : 'left' }]}>
                  {b.ordered ? `${b.n}.` : b.depth ? '◦' : '•'}
                </Text>
                <View style={{ flex: 1 }}><Inline src={b.text} /></View>
              </View>
            );
          case 'quote':
            return (
              <View key={i} style={[gap, { [rtl ? 'borderRightWidth' : 'borderLeftWidth']: 3, borderColor: rule, [rtl ? 'paddingRight' : 'paddingLeft']: 10 }]}>
                <Inline src={b.text} style={{ opacity: 0.8 }} />
              </View>
            );
          case 'code':
            return (
              <View key={i} style={[gap, { backgroundColor: subtle, borderRadius: 12, padding: 10 }]}>
                <Text selectable style={{ color, fontFamily: MONO, fontSize: fontSize - 2, lineHeight: lineHeight - 4 }}>{b.text}</Text>
              </View>
            );
          case 'table':
            return (
              <View key={i} style={[gap, { borderWidth: 1, borderColor: rule, borderRadius: 12, overflow: 'hidden' }]}>
                {[b.head, ...b.rows].map((row, r) => (
                  <View key={r} style={{ flexDirection: rtl ? 'row-reverse' : 'row', backgroundColor: r === 0 ? subtle : undefined, borderTopWidth: r ? 1 : 0, borderColor: rule }}>
                    {b.head.map((_, c) => (
                      <View key={c} style={{ flex: 1, padding: 8, borderLeftWidth: c ? 1 : 0, borderColor: rule }}>
                        <Inline src={row[c] ?? ''} style={{ fontSize: fontSize - 2, lineHeight: lineHeight - 4, fontWeight: r === 0 ? '700' : undefined }} />
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            );
          case 'hr':
            return <View key={i} style={[gap, { height: 1, backgroundColor: rule, marginVertical: 4 }]} />;
        }
      })}
    </View>
  );
}

// ------------------------------------------------------------------ editing
export type Selection = { start: number; end: number };
export type Format = 'bold' | 'italic' | 'strike' | 'code' | 'heading' | 'bullet' | 'numbered' | 'quote';
const WRAP: Partial<Record<Format, string>> = { bold: '**', italic: '_', strike: '~~', code: '`' };
const PREFIX: Partial<Record<Format, string>> = { heading: '### ', bullet: '- ', numbered: '1. ', quote: '> ' };

/**
 * Applies a toolbar format to the draft. Wraps the selection (or puts the
 * cursor between the markers), or toggles a line prefix on every selected line.
 */
export function applyFormat(text: string, sel: Selection, f: Format): { text: string; sel: Selection } {
  const start = Math.min(sel.start, sel.end);
  const end = Math.max(sel.start, sel.end);
  const mark = WRAP[f];
  if (mark) {
    const inner = text.slice(start, end);
    // Already wrapped: unwrap.
    if (text.slice(start - mark.length, start) === mark && text.slice(end, end + mark.length) === mark) {
      return { text: text.slice(0, start - mark.length) + inner + text.slice(end + mark.length), sel: { start: start - mark.length, end: end - mark.length } };
    }
    return { text: text.slice(0, start) + mark + inner + mark + text.slice(end), sel: { start: start + mark.length, end: end + mark.length } };
  }
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const nl = text.indexOf('\n', end);
  const lineEnd = nl < 0 ? text.length : nl;
  const lines = text.slice(lineStart, lineEnd).split('\n');
  const re = { heading: /^#{1,6}\s+/, bullet: /^[-*+]\s+/, numbered: /^\d{1,3}[.)]\s+/, quote: /^>\s?/ }[f as 'heading'];
  const allOn = lines.every((l) => re.test(l));
  const next = lines.map((l, i) => {
    const bare = l.replace(/^(#{1,6}\s+|[-*+]\s+|\d{1,3}[.)]\s+|>\s?)/, '');
    if (allOn) return bare;
    return f === 'numbered' ? `${i + 1}. ${bare}` : PREFIX[f] + bare;
  });
  const block = next.join('\n');
  const delta = block.length - (lineEnd - lineStart);
  const caret = Math.max(lineStart, end + delta);
  return { text: text.slice(0, lineStart) + block + text.slice(lineEnd), sel: start === end ? { start: caret, end: caret } : { start: lineStart, end: lineStart + block.length } };
}

const TOOLS: { f: Format; icon: React.ComponentProps<typeof MIcon>['name']; label: string }[] = [
  { f: 'bold', icon: 'format-bold', label: 'Bold' },
  { f: 'italic', icon: 'format-italic', label: 'Italic' },
  { f: 'strike', icon: 'format-strikethrough', label: 'Strikethrough' },
  { f: 'heading', icon: 'format-header-3', label: 'Heading' },
  { f: 'bullet', icon: 'format-list-bulleted', label: 'Bullet list' },
  { f: 'numbered', icon: 'format-list-numbered', label: 'Numbered list' },
  { f: 'quote', icon: 'format-quote-close', label: 'Quote' },
  { f: 'code', icon: 'code-tags', label: 'Code' },
];

/** Formatting buttons for a Markdown text box, plus a preview toggle. */
export function MarkdownToolbar({
  onFormat, preview, onTogglePreview,
}: { onFormat: (f: Format) => void; preview: boolean; onTogglePreview: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, paddingRight: 8 }} style={{ flex: 1 }}>
        {TOOLS.map((t) => (
          <Pressable
            key={t.f}
            onPress={() => onFormat(t.f)}
            disabled={preview}
            accessibilityRole="button"
            accessibilityLabel={t.label}
            hitSlop={4}
            style={({ pressed }) => ({ width: 36, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? colors.soft : 'transparent', opacity: preview ? 0.35 : 1 })}
          >
            <MIcon name={t.icon} size={20} color={colors.ink} />
          </Pressable>
        ))}
      </ScrollView>
      <Pressable
        onPress={onTogglePreview}
        accessibilityRole="button"
        accessibilityLabel={preview ? 'Edit' : 'Preview'}
        style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, height: 32, borderRadius: 16, backgroundColor: preview ? colors.ink : colors.soft }}
      >
        <MIcon name={preview ? 'pencil-outline' : 'eye-outline'} size={16} color={preview ? colors.white : colors.ink} />
        <Text style={{ marginLeft: 4, fontSize: 12, fontWeight: '700', color: preview ? colors.white : colors.ink }}>{preview ? 'Edit' : 'Preview'}</Text>
      </Pressable>
    </View>
  );
}
