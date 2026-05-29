// tools/registry.ts
import fs from "fs";
import path from "path";
import lockfile from "proper-lockfile";
import type { Registry, RegistryEntry } from "../types.js";

function getRegistryPath(outputBase: string, projectName: string): string {
  return path.join(outputBase, projectName, "generated-registry.json");
}

/**
 * 读取注册表（线程安全）
 */
export function readRegistry(
  outputBase: string,
  projectName: string,
): Registry {
  const registryPath = getRegistryPath(outputBase, projectName);
  if (!fs.existsSync(registryPath)) {
    return {};
  }
  const raw = fs.readFileSync(registryPath, "utf-8");
  return JSON.parse(raw) as Registry;
}

/**
 * 更新注册表中的单个条目（使用文件锁保证并发安全）
 */
export async function updateRegistry(
  outputBase: string,
  projectName: string,
  className: string,
  entry: RegistryEntry,
): Promise<void> {
  const registryPath = getRegistryPath(outputBase, projectName);
  ensureDir(path.dirname(registryPath));

  // 确保文件存在（proper-lockfile 要求文件存在）
  if (!fs.existsSync(registryPath)) {
    fs.writeFileSync(registryPath, "{}", "utf-8");
  }

  let release: (() => Promise<void>) | null = null;
  try {
    release = await lockfile.lock(registryPath, {
      retries: { retries: 5, minTimeout: 100 },
    });
    const current: Registry = JSON.parse(
      fs.readFileSync(registryPath, "utf-8"),
    );
    current[className] = entry;
    fs.writeFileSync(registryPath, JSON.stringify(current, null, 2), "utf-8");
  } finally {
    if (release) await release();
  }
}

/**
 * 检查哪些类名已在注册表中
 */
export function checkRegistry(
  outputBase: string,
  projectName: string,
  classNames: string[],
): {
  existing: Array<{ className: string } & RegistryEntry>;
  missing: string[];
} {
  const registry = readRegistry(outputBase, projectName);
  const existing: Array<{ className: string } & RegistryEntry> = [];
  const missing: string[] = [];

  for (const name of classNames) {
    if (registry[name]) {
      existing.push({ className: name, ...registry[name] });
    } else {
      missing.push(name);
    }
  }

  return { existing, missing };
}

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
