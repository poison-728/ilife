import { describe, expect, it } from 'vitest';

import { compareVersion, isTombstone, mergeEntities, pickWinner, stableStringify } from '../src/sync/merge.js';
import type { SyncEntity } from '../src/sync/types.js';

function entity(uuid: string, updatedAt: number, extra: Record<string, unknown> = {}): SyncEntity {
  return { uuid, updatedAt, deletedAt: null, ...extra } as SyncEntity;
}

function tombstone(uuid: string, updatedAt: number): SyncEntity {
  return { uuid, updatedAt, deletedAt: updatedAt };
}

/** 洗牌，用于验证结果与输入顺序无关 */
function shuffle<T>(items: T[], seed: number): T[] {
  const copy = [...items];
  let s = seed;
  for (let i = copy.length - 1; i > 0; i -= 1) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

describe('stableStringify', () => {
  it('键顺序不同但内容相同，序列化结果必须一致', () => {
    const a = { uuid: 'x', updatedAt: 1, deletedAt: null, note: '午饭' };
    const b = { note: '午饭', deletedAt: null, updatedAt: 1, uuid: 'x' };
    expect(stableStringify(a)).toBe(stableStringify(b));
  });

  it('数组顺序不同，序列化结果不同（数组顺序是数据的一部分）', () => {
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
  });

  it('嵌套对象同样按键排序', () => {
    const a = { outer: { b: 2, a: 1 } };
    const b = { outer: { a: 1, b: 2 } };
    expect(stableStringify(a)).toBe(stableStringify(b));
  });
});

describe('compareVersion', () => {
  it('updatedAt 大的更新', () => {
    expect(compareVersion(entity('x', 100), entity('x', 200))).toBeLessThan(0);
    expect(compareVersion(entity('x', 200), entity('x', 100))).toBeGreaterThan(0);
  });

  it('updatedAt 相同且内容相同，返回 0', () => {
    expect(compareVersion(entity('x', 100), entity('x', 100))).toBe(0);
  });

  it('updatedAt 相同但内容不同，必须给出确定性的非零结果', () => {
    const a = entity('x', 100, { note: '甲' });
    const b = entity('x', 100, { note: '乙' });
    expect(compareVersion(a, b)).not.toBe(0);
    // 反过来比较必须符号相反，否则不构成全序
    expect(compareVersion(b, a)).toBe(-compareVersion(a, b));
  });
});

describe('pickWinner', () => {
  it('时间新的胜出', () => {
    const older = entity('x', 100, { note: '旧' });
    const newer = entity('x', 200, { note: '新' });
    expect(pickWinner(older, newer)).toBe(newer);
    expect(pickWinner(newer, older)).toBe(newer);
  });

  it('相同时间戳不同内容时，两端算出的胜者必须一致', () => {
    const a = entity('x', 100, { note: '甲' });
    const b = entity('x', 100, { note: '乙' });
    // 无论调用顺序如何，胜者都应是同一个
    expect(pickWinner(a, b)).toBe(pickWinner(b, a));
  });
});

describe('mergeEntities', () => {
  it('两侧 uuid 不同则全部保留——这是「两人各记一笔互不覆盖」的算法基础', () => {
    const local = [entity('a1', 100, { amount: 1000 })];
    const remote = [entity('b1', 200, { amount: 2000 })];
    const { merged, changed } = mergeEntities(local, remote);
    expect(merged).toHaveLength(2);
    expect(merged.map((e) => e.uuid).sort()).toEqual(['a1', 'b1']);
    expect(changed).toBe(1);
  });

  it('同 uuid 时 updatedAt 大的胜出', () => {
    const local = [entity('x', 100, { note: '旧' })];
    const remote = [entity('x', 200, { note: '新' })];
    const { merged } = mergeEntities(local, remote);
    expect(merged).toHaveLength(1);
    expect((merged[0] as unknown as { note: string }).note).toBe('新');
  });

  it('墓碑与普通记录同等裁决：删除时间更新则删除生效', () => {
    const local = [entity('x', 100, { note: '还在' })];
    const remote = [tombstone('x', 200)];
    const { merged } = mergeEntities(local, remote);
    expect(isTombstone(merged[0]!)).toBe(true);
  });

  it('删除后又重新编辑，编辑时间更新则记录复活', () => {
    const local = [tombstone('x', 100)];
    const remote = [entity('x', 200, { note: '改回来了' })];
    const { merged } = mergeEntities(local, remote);
    expect(isTombstone(merged[0]!)).toBe(false);
  });

  it('墓碑不会被物理删除，必须留在集合里参与同步', () => {
    const { merged } = mergeEntities([tombstone('x', 100)], []);
    expect(merged).toHaveLength(1);
    expect(isTombstone(merged[0]!)).toBe(true);
  });

  it('满足交换律：merge(A,B) 与 merge(B,A) 结果相同', () => {
    const a = [entity('x', 100, { note: '甲' }), entity('y', 300, { note: '只在本侧' })];
    const b = [entity('x', 200, { note: '乙' }), entity('z', 50, { note: '只在对侧' })];
    const ab = mergeEntities(a, b).merged;
    const ba = mergeEntities(b, a).merged;
    expect(stableStringify(ab)).toBe(stableStringify(ba));
  });

  it('满足幂等：merge(A,A) 与 A 相同', () => {
    const a = [entity('x', 100, { note: '甲' }), entity('y', 200)];
    const once = mergeEntities(a, []).merged;
    const twice = mergeEntities(once, once).merged;
    expect(stableStringify(twice)).toBe(stableStringify(once));
  });

  it('满足结合律，且与输入顺序无关', () => {
    const a = [entity('x', 100, { note: '甲' })];
    const b = [entity('x', 200, { note: '乙' }), entity('y', 100)];
    const c = [entity('y', 300, { note: '丙' }), entity('z', 100)];

    const left = mergeEntities(mergeEntities(a, b).merged, c).merged;
    const right = mergeEntities(a, mergeEntities(b, c).merged).merged;
    expect(stableStringify(left)).toBe(stableStringify(right));

    // 打乱输入顺序后结果仍然一致
    const shuffled = mergeEntities(shuffle([...a, ...b, ...c], 7), []).merged;
    const normal = mergeEntities([...a, ...b, ...c], []).merged;
    expect(stableStringify(shuffled)).toBe(stableStringify(normal));
  });

  it('输出按 uuid 升序，便于比对与快照测试', () => {
    const { merged } = mergeEntities([entity('c', 1), entity('a', 1), entity('b', 1)], []);
    expect(merged.map((e) => e.uuid)).toEqual(['a', 'b', 'c']);
  });

  it('重复合并同一批数据不会重复插入', () => {
    const remote = [entity('x', 100), entity('y', 100)];
    const first = mergeEntities([], remote);
    expect(first.changed).toBe(2);
    const second = mergeEntities(first.merged, remote);
    expect(second.changed).toBe(0);
    expect(second.merged).toHaveLength(2);
  });
});
