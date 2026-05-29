// tools/output.ts
import fs from "fs";
import path from "path";

/**
 * 写入单个文件（create 或 append 模式）
 * - create: 直接写入新文件（覆盖已存在）
 * - append: 定位文件末尾最后一个 `}`，在其前插入 code
 */
export function writeOutput(
  nodeProjectPath: string,
  filePath: string,
  code: string,
  mode: "create" | "append",
): void {
  const absPath = path.isAbsolute(filePath)
    ? filePath
    : path.join(nodeProjectPath, filePath);

  ensureDir(path.dirname(absPath));

  if (mode === "create") {
    fs.writeFileSync(absPath, code, "utf-8");
    console.log(`  ✍️  create  ${filePath}`);
  } else {
    // append 模式：在文件末尾最后一个 } 之前插入
    if (!fs.existsSync(absPath)) {
      // 文件不存在时退化为 create
      fs.writeFileSync(absPath, code, "utf-8");
      console.log(`  ✍️  create (fallback)  ${filePath}`);
      return;
    }
    const existing = fs.readFileSync(absPath, "utf-8");
    const lastBrace = existing.lastIndexOf("}");
    if (lastBrace === -1) {
      // 没有 }，直接追加到末尾
      fs.writeFileSync(absPath, existing + "\n" + code, "utf-8");
    } else {
      const inserted =
        existing.slice(0, lastBrace) +
        "\n" +
        code +
        "\n" +
        existing.slice(lastBrace);
      fs.writeFileSync(absPath, inserted, "utf-8");
    }
    console.log(`  ✍️  append  ${filePath}`);
  }
}

/**
 * 批量写入（用于 CodeOutputSchema 的 newFiles / appendToFiles）
 */
export function writeBatchOutput(
  nodeProjectPath: string,
  newFiles: Array<{ filePath: string; code: string }>,
  appendToFiles: Array<{ filePath: string; code: string }>,
): void {
  for (const f of newFiles) {
    writeOutput(nodeProjectPath, f.filePath, f.code, "create");
  }
  for (const f of appendToFiles) {
    writeOutput(nodeProjectPath, f.filePath, f.code, "append");
  }
}

/**
 * 从生成的 TypeScript 代码中提取 export 签名行
 * 提取所有 export class / export function / export interface / export const / export type 的首行
 */
export function extractSignature(code: string): string {
  const lines = code.split("\n");
  const signatures: string[] = [];
  const exportPattern =
    /^export\s+(default\s+)?(class|function|interface|const|type|enum|abstract)/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (exportPattern.test(line.trim())) {
      signatures.push(line.trim());
    }
  }

  return signatures.join("\n");
}

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
