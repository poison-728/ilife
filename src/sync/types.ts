/**
 * 同步核心的类型定义。
 *
 * 设计要点：同步引擎「实体无关」——它只认识 SyncEntity 的三个字段
 * （uuid / updatedAt / deletedAt），不关心这个实体是交易、账户还是将来的打卡记录。
 * 新增实体类型时，只需在 ENTITY_TYPES 里登记，同步代码零改动。
 */

/**
 * 参与同步的实体类型。将来加模块只需在此登记。
 *
 * `memberProfiles` 是成员资料（昵称/头像）。它必须同步，否则对端的账目
 * 到了本机只剩一串成员 ID——CSV 导出、成员对比都认不出是谁记的。
 */
export const ENTITY_TYPES = [
  'ledgers',
  'accounts',
  'categories',
  'transactions',
  'goals',
  'budgets',
  'memberProfiles',
] as const;

export type EntityType = (typeof ENTITY_TYPES)[number];

/**
 * 所有可同步实体的最小契约。
 * 业务实体在此之上扩展自己的字段，但必须保留这三个。
 */
export interface SyncEntity {
  /** 全局唯一标识，客户端生成，用于跨设备识别同一条记录 */
  uuid: string;
  /** 最后修改时间（毫秒时间戳），LWW 裁决的依据 */
  updatedAt: number;
  /** 墓碑：非 null 表示已删除。删除必须用墓碑而非物理删除，否则无法同步给对端 */
  deletedAt: number | null;
}

/** 云盘上单个变更文件的结构 */
export interface ChangeFile {
  version: 1;
  /** 写入这个文件的成员 ID */
  member: string;
  /** 分片年份 */
  year: number;
  /** 文件整体写入时间 */
  updatedAt: number;
  /** 按实体类型分组；没有该类型的记录时为 undefined */
  entities: Partial<Record<EntityType, SyncEntity[]>>;
}

export interface FileInfo {
  path: string;
  /** 文件版本标识；服务端不返回时为 null */
  etag: string | null;
  /**
   * 服务端记录的「最后修改时间」（毫秒）。仅用于时钟偏差检测；
   * 后端拿不到该属性时省略，不能按本地时间猜测。
   */
  lastModified?: number | null;
  /**
   * 本次列目录响应里的服务端时间（HTTP Date，毫秒）。
   * 仅用于发现本机时钟偏差，不是业务时间，也不会写入账本。
   */
  serverTime?: number | null;
}

export interface ReadResult {
  /** 文件不存在时为 null（与「空文件」区分开） */
  data: string | null;
  etag: string | null;
}

/**
 * 存储后端抽象。同步引擎只调用这三个方法，不关心背后是 WebDAV、对象存储还是本地文件夹。
 * 这是「存储适配层可替换」约束的落点。
 */
export interface StorageBackend {
  /** 列出目录下的文件（不含子目录） */
  listFiles(dir: string): Promise<FileInfo[]>;
  readFile(path: string): Promise<ReadResult>;
  /**
   * 写入文件。
   * @param ifMatch 条件写：
   *   - undefined 表示无条件写入
   *   - null 表示要求文件当前必须不存在（创建语义）
   *   - 字符串表示要求当前 ETag 与之匹配
   * @returns 写入后的新 ETag
   * @throws {PreconditionFailedError} 条件不满足
   */
  writeFile(path: string, data: string, ifMatch?: string | null): Promise<string>;
}

/** 条件写失败：说明有人在我们读取之后改了这个文件 */
export class PreconditionFailedError extends Error {
  override readonly name = 'PreconditionFailedError';
  constructor(path: string) {
    super(`写入前置条件不满足，文件已被他人修改: ${path}`);
  }
}

/** 本地数据存储抽象。M0 阶段用内存实现，M1 起换成 expo-sqlite。 */
export interface LocalStore {
  /** 读取某类型下的全部记录（含墓碑） */
  readAll(type: EntityType): Promise<SyncEntity[]>;
  /** 按 uuid 覆盖写入；不存在的插入，已存在的替换。不会删除未提及的记录。 */
  upsertMany(type: EntityType, entities: SyncEntity[]): Promise<void>;
}

/**
 * 可选的 ETag 缓存：远端文件自上次下载后没变就跳过下载。
 * 用于节省流量与请求次数（坚果云每 30 分钟限 600 次请求）。
 *
 * 实现方必须保证：缓存的生命周期与本地数据一致——
 * 本地库被清空或恢复时缓存也要一并失效，否则会误判「已合并过」而漏下远端数据。
 */
export interface EtagCache {
  get(path: string): Promise<string | null>;
  set(path: string, etag: string | null): Promise<void>;
}

export interface SyncOptions {
  /** 本机成员 ID */
  memberId: string;
  /** 云盘上的账本目录，例如 'family' 或 'personal' */
  dir: string;
  /** 参与同步的实体类型，默认全部 */
  entityTypes?: readonly EntityType[];
  /** 冲突重试上限，默认 3 */
  maxRetries?: number;
  /** 当前时间（毫秒），便于测试注入 */
  now?: number;
  /** ETag 缓存，不传则每次都下载全部文件 */
  etagCache?: EtagCache;
}

/**
 * 一次同步中发现的时钟偏差证据。
 *
 * 基准是云盘服务器时间，而不是本机时间：只有这样才能区分「谁快了、谁慢了」。
 * skewMs 为正表示该设备的时钟快于服务器，为负表示慢于服务器。
 * 这只是提醒，不参与 LWW 裁决，也不会修改任何记录的时间戳。
 */
export interface ClockSkewObservation {
  /** local = 本机相对服务器；remote = 云盘上其他成员写入的文件相对服务器 */
  role: 'local' | 'remote';
  skewMs: number;
  /** 对端写入者；本机为 null */
  memberId: string | null;
}

export interface SyncReport {
  /** 从对端拉取并合并进来的记录数 */
  pulled: number;
  /** 推送到自己文件的记录数 */
  pushed: number;
  /** 发生条件写冲突并重试的次数 */
  conflicts: number;
  /** 因 ETag 未变而跳过下载的文件数 */
  skipped: number;
  /** 读取失败或解析失败的文件 */
  failedFiles: string[];
  /** 是否因为重试耗尽而中止 */
  aborted: boolean;
  /** 检测到的时钟偏差（超过阈值才记录）；只是提醒，不影响同步是否完成 */
  clockSkews: ClockSkewObservation[];
}
