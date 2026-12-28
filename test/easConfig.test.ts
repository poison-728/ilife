import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

describe('B4 EAS 安卓 APK 构建配置', () => {
  it('preview 配置产出可直装 APK，且是独立安装包而非 development client', () => {
    const eas = JSON.parse(readFileSync(join(ROOT, 'eas.json'), 'utf8'));
    expect(eas.build.preview.distribution).toBe('internal');
    expect(eas.build.preview.android.buildType).toBe('apk');
    expect(eas.build.preview.developmentClient).not.toBe(true);
    expect(typeof eas.cli.version).toBe('string');
    // 手动维护 versionCode，与升级文档一致，并消除新版 EAS 的配置告警
    expect(eas.cli.appVersionSource).toBe('local');
  });

  it('提供一键 APK 构建脚本，不新增 eas-cli 项目依赖', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts['build:apk']).toContain('eas-cli@28.5.0 build -p android --profile preview');
    // projectId 与云端 keystore 已就绪后走非交互，避免末尾询问装模拟器再因本机无 adb 报错
    expect(pkg.scripts['build:apk']).toContain('--non-interactive');
    expect(pkg.scripts['eas:login']).toContain('eas-cli@28.5.0 login');
    expect(pkg.dependencies['eas-cli']).toBeUndefined();
    expect(pkg.devDependencies['eas-cli']).toBeUndefined();
    expect(Object.keys(pkg.dependencies)).toHaveLength(12);
    expect(Object.keys(pkg.devDependencies)).toHaveLength(4);
  });

  it('Android 包名与 versionCode 明确存在', () => {
    const app = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8'));
    expect(app.expo.android.package).toBe('com.ilife.ledger');
    expect(Number.isInteger(app.expo.android.versionCode)).toBe(true);
    expect(app.expo.android.versionCode).toBeGreaterThanOrEqual(2);
    // 首次 EAS 构建已创建的 EAS 项目关联不能丢，否则后续可能建到另一个项目下
    expect(app.expo.extra.eas.projectId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it('App 名称与图标配置完整，图标为 1024×1024 正方形 PNG', () => {
    const app = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8')).expo;
    expect(app.name).toBe('Instant');
    expect(app.android.package).toBe('com.ilife.ledger');

    const iconPaths = [
      app.icon,
      app.android.adaptiveIcon.foregroundImage,
      app.android.adaptiveIcon.monochromeImage,
    ];
    expect(app.android.adaptiveIcon.backgroundColor).toBe('#F8F6F3');
    for (const relPath of iconPaths) {
      const fullPath = join(ROOT, relPath);
      expect(existsSync(fullPath)).toBe(true);
      const buf = readFileSync(fullPath);
      // PNG 固定签名 + IHDR 中宽/高各 4 字节大端整数
      expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(buf.readUInt32BE(16)).toBe(1024);
      expect(buf.readUInt32BE(20)).toBe(1024);
      // 色彩类型 6 = RGBA（保留透明通道，安卓自适应前景需要）
      expect(buf[25]).toBe(6);
    }
  });
});
