import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * `StyleSheet.create` 的返回类型不会在缺失某个 key 时可靠地报错：
 * 清理旧样式时删掉仍在使用的 `styles.card`，typecheck 仍会通过，
 * 但真机上卡片背景、圆角和内边距会直接消失。
 *
 * 这个静态守卫扫描所有 TSX 里的 `styles.foo` 引用，确保同一文件里
 * 都有对应的顶层样式定义。它不替代真机视觉验收，只拦住这类静默回归。
 */

const ROOT = process.cwd();

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function styleDefinitions(source: string): Set<string> {
  const marker = 'StyleSheet.create({';
  const start = source.indexOf(marker);
  if (start === -1) return new Set();

  const defs = new Set<string>();
  const body = source.slice(start + marker.length);
  for (const line of body.split(/\r?\n/)) {
    // 顶层样式定义缩进两格；嵌套属性（如 fontWeight）缩进更深，不会被误收。
    const match = /^ {2}([A-Za-z_$][\w$]*):/.exec(line);
    if (match !== null) defs.add(match[1]!);
    if (line.startsWith('});')) break;
  }
  return defs;
}

describe('UI 样式引用', () => {
  it('每个 styles.* 引用在同一文件里都有顶层样式定义', () => {
    const files = [
      join(ROOT, 'App.tsx'),
      ...walk(join(ROOT, 'src')).filter((file) => file.endsWith('.tsx')),
    ];

    const problems: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const definitions = styleDefinitions(source);
      const references = new Set(
        Array.from(source.matchAll(/styles\.([A-Za-z_$][\w$]*)/g), (m) => m[1]!),
      );
      const missing = [...references].filter((name) => !definitions.has(name));
      if (missing.length > 0) {
        problems.push(`${relative(ROOT, file).replaceAll('\\', '/')}: ${missing.join(', ')}`);
      }
    }

    expect(problems).toEqual([]);
  });

  it('依赖主题颜色的样式表都按浅/深两套色板生成', () => {
    const files = [
      join(ROOT, 'App.tsx'),
      ...walk(join(ROOT, 'src')).filter((file) => file.endsWith('.tsx')),
    ];
    const problems: string[] = [];

    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      // theme.tsx 只提供上下文与调色板，本身不定义页面样式。
      if (relative(ROOT, file).replaceAll('\\', '/') === 'src/core/theme.tsx') continue;
      if (!source.includes('StyleSheet.create({')) continue;

      const themed =
        source.includes('const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({') &&
        source.includes('const styles = themedStyles(createThemedStyles);');
      if (!themed) {
        problems.push(
          `${relative(ROOT, file).replaceAll('\\', '/')}: 样式表仍在模块加载时静态求值，切换主题不会更新`,
        );
      }
    }

    expect(problems).toEqual([]);
  });
});
