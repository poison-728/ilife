# 家庭账本（ilife-ledger）

两人共用的记账 App。Expo + React Native + 本地 SQLite，**数据只存在自己手机上**，通过坚果云 WebDAV 同步（同步引擎已写完，尚未接入界面）。

> **接手开发前先读 [`家庭共享账本-计划书.md`](家庭共享账本-计划书.md)**——它包含全部设计决策、代码结构说明、踩过的坑和后续里程碑。本文只讲怎么跑起来。

---

## 当前进度

| 阶段 | 状态 |
| --- | --- |
| M0 技术可行性验证 | ✅ 完成 |
| M1 单人本地闭环（记账/明细/统计/子分类/账户管理） | ✅ 完成，真机验收通过 |
| M1+ 完善（编辑账目/补记日期/首页改造/图表日·月·年/饼图/记账弹层/键盘互斥） | ✅ 完成，真机验收通过 |
| **M2 云盘同步接入界面** | ⬅️ **下一步** |
| M3 家庭账本 / M4 资产与目标 / M5 导出备份 | 待办 |

**代码量**：源码 39 文件 / 6569 行，测试 8 文件 / 210 个测试全绿。

---

## 环境要求

| 工具 | 版本 | 备注 |
| --- | --- | --- |
| Node.js | **v22.23.4**（≥ 22.5） | 22.5+ 才有 `node:sqlite`，测试依赖它 |
| npm | 10.9.9 | 锁文件是 `package-lock.json`，**不要用 yarn/pnpm** |
| Expo Go（手机） | **SDK 58** | 版本必须与项目一致，否则报不兼容 |
| 网络 | 手机与电脑同一 WiFi | 扫码预览需要 |

---

## 上手

```bash
git clone https://github.com/poison-728/ilife.git
cd ilife

npm install

npm run typecheck    # 应零错误
npm test             # 应 210 个测试全绿

npx expo start       # 手机用 Expo Go 扫终端里的二维码
```

改代码后在终端按 `r` 热重载，不用重启服务。

### 常用命令

```bash
npm test                               # 全量测试（210 个）
npx vitest run test/domain.test.ts     # 只跑一个文件
npx vitest                             # 监听模式

# 验证能打包（不产生可安装的 APK）
npx expo export --platform android --output-dir dist

# 连真实坚果云跑端到端测试（不给环境变量时自动跳过）
WEBDAV_URL='https://dav.jianguoyun.com/dav/' \
WEBDAV_USER='<邮箱>' \
WEBDAV_PASS='<应用密码>' \
npx vitest run test/e2e.webdav.test.ts
```

**提交前必跑** `npm run typecheck && npm test`，两条都要干净。

---

## 代码结构

```
src/
├── constants/    纯常量：设计令牌、分类/账户预设、UUID
├── domain/       ★ 纯函数业务层（金额、余额、统计、分类层级、日期），零依赖最好测
├── db/           数据访问：驱动抽象、表结构与迁移（当前 v4）、repositories（业务查询）
├── sync/         ★ 同步层（已写完，未接入界面）：LWW 合并、引擎、WebDAV 后端
├── core/         App 状态（DB 初始化、成员、账本、刷新计数器）
├── components/   NumberPad（自绘数字键盘）、DatePicker（自绘日历）、PieChart、TabBar
└── screens/      8 个页面（记账/明细/统计/发现/我的 + 3 个管理页 + 首次启动）
test/             8 个测试文件
docs/             M0 验证记录
```

**分层规则**（接手后请遵守）

| 层 | 只做 | 禁止 |
| --- | --- | --- |
| `screens/` `components/` | 展示、收集输入 | 直接写 SQL、判断同步状态 |
| `domain/` | 纯计算 | 依赖数据库、依赖 React Native |
| `db/repositories.ts` | 存取与查询 | 业务计算 |
| `sync/engine.ts` | 找差异、合并、裁决 | 关心传输协议 |
| `sync/backends/*` | 抽象读写文件 | 任何业务逻辑 |

**新增功能的顺序**：先在 `domain/` 写纯函数并测试 → 再在 `db/` 加存取 → 最后接界面。反过来做会写出无法测试的逻辑。

---

## 三条改代码前必须知道的硬约束

1. **金额一律整数「分」**，绝不用浮点元。¥12.50 存 `1250`。
2. **只能新增迁移，不能改已有迁移**（`src/db/schema.ts`）。已装机的用户跑不到旧版本。
3. **软删除，不要物理删除**。删除靠 `deleted_at` 墓碑同步；物理删除会让对端把这条当成"从未存在"重新插回来。

---

## 五个已经踩过的坑

**1. 相对导入不能带 `.js` 后缀**
Metro（React Native 的打包器）会解析失败。项目里一律写 `from './foo'`，不是 `from './foo.js'`。

**2. 不要用 `react-native` 自带的 `SafeAreaView`**
它在安卓上是空操作，只是个普通 View，会让内容顶到状态栏下面。必须用 `react-native-safe-area-context` 的版本。

**3. 不要建 `src/app/` 目录**
Expo 会把它识别成 Expo Router 的路由目录。已改名为 `src/core/`。

**4. WebDAV 请求必须显式设置 `Content-Type: text/xml`**
否则安卓只报一句毫无线索的 `Network request failed`（React Native 0.62 之后的行为变化）。

**5. 自绘数字键盘与系统键盘必须互斥**
备注输入框一聚焦，系统键盘会从底部顶上来。若此时自绘键盘仍渲染，**两个键盘叠着占掉大半屏**，分类区被挤到 0 高度，光标手柄还会压在数字键上。`EntryScreen` 监听 `keyboardDidShow` / `keyboardDidHide`，弹起时**不渲染 `NumberPad`**；点金额区用 `Keyboard.dismiss()` 收键盘。新增任何会弹系统键盘的输入框时，确认这条仍然成立。

---

## 两条实现上的硬约束

**日期选择器与饼图都是自绘的，不要引库。** 计划书验收标准是"直接依赖 ≤ 15"，当前正好 15 个，装 `@react-native-community/datetimepicker` 或图表库都会超标。`react-native-svg` 已在依赖里（饼图用它），日期选择器是纯 `View` 网格（`components/DatePicker.tsx`）。

---

## 坚果云配置

同步用的是坚果云 WebDAV（已实测支持 `If-Match` 条件写）。配置时：

- 地址：`https://dav.jianguoyun.com/dav/`
- 账号：注册邮箱
- 密码：**必须用"应用密码"，不能用登录密码**
  - 生成路径：账户信息 → 安全选项 → 第三方应用管理 → 添加应用密码
  - 密码只显示一次，当场复制

**已实测的三个限制**（代码已据此处理）

| 限制 | 行为 |
| --- | --- |
| 不支持 `If-None-Match` | 重复创建返回 204 而非 412 → 代码不发这个头 |
| PUT 响应不返回 ETag | 只有 GET 才有 → 写入后必须回读一次 |
| 不支持删除目录 | DELETE 返回 403 → 不依赖该能力 |

免费版每 30 分钟限 600 次请求，所以同步设计成"打开 App 时 + 手动"，**不要做"每次记账都同步"**。

---

## 凭证安全

- 坚果云应用密码**只通过环境变量传给测试脚本，从不写进任何文件**
- `.gitignore` 已排除 `.env` / `.env.*` / `*.local` / `secrets.json`
- 换应用密码后应重跑一次端到端测试确认链路仍通

---

## 尚未验证的三项

| # | 待验证 | 需要什么 |
| --- | --- | --- |
| B2 | RN 运行时能否正常发 PROPFIND | 一台安卓真机 |
| B3 | 两台真机并发写同一文件 | 两台安卓设备 |
| B4 | EAS Build 能否出 APK | Expo 账号 |

B2/B3 必须在 M2 接入界面时验证。B4 不阻塞开发。

---

## 详细文档

- **[家庭共享账本-计划书.md](家庭共享账本-计划书.md)** — 完整交接文档：需求边界、决策理由、数据模型、里程碑、风险清单
- **[docs/M0-验证记录.md](docs/M0-验证记录.md)** — 技术可行性验证记录：合并算法性质、真实坚果云端到端结果
