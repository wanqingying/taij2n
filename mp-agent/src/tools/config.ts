// tools/config.ts
import fs from "fs";
import path from "path";
import type { J2nConfig } from "../types.js";

const CONFIG_FILENAME = "j2n-config.json";

/**
 * 加载 j2n-config.json，路径相对于当前工作目录或指定路径
 */
export function loadConfig(configPath?: string): J2nConfig {
  const resolvedPath = configPath
    ? path.isAbsolute(configPath)
      ? configPath
      : path.resolve(process.cwd(), configPath)
    : path.resolve(process.cwd(), CONFIG_FILENAME);

  if (!fs.existsSync(resolvedPath)) {
    throw new Error(
      `配置文件不存在: ${resolvedPath}\n请先创建 j2n-config.json`,
    );
  }

  const raw = fs.readFileSync(resolvedPath, "utf-8");
  return JSON.parse(raw) as J2nConfig;
}

/**
 * 将 config 对象写回 j2n-config.json（部分更新，保留未变字段）
 */
export function saveConfig(
  updates: Partial<J2nConfig>,
  configPath?: string,
): void {
  const resolvedPath = configPath
    ? path.isAbsolute(configPath)
      ? configPath
      : path.resolve(process.cwd(), configPath)
    : path.resolve(process.cwd(), CONFIG_FILENAME);

  let existing: J2nConfig;
  if (fs.existsSync(resolvedPath)) {
    existing = JSON.parse(fs.readFileSync(resolvedPath, "utf-8"));
  } else {
    existing = {} as J2nConfig;
  }

  const merged = deepMerge(existing, updates);
  fs.writeFileSync(resolvedPath, JSON.stringify(merged, null, 2), "utf-8");
}

function deepMerge<T extends object>(target: T, source: Partial<T>): T {
  const result = { ...target };
  for (const key of Object.keys(source) as (keyof T)[]) {
    const sv = source[key];
    const tv = target[key];
    if (
      sv !== undefined &&
      typeof sv === "object" &&
      !Array.isArray(sv) &&
      tv !== undefined &&
      typeof tv === "object" &&
      !Array.isArray(tv)
    ) {
      result[key] = deepMerge(tv as object, sv as object) as T[keyof T];
    } else if (sv !== undefined) {
      result[key] = sv as T[keyof T];
    }
  }
  return result;
}
