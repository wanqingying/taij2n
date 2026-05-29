import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { tool } from "ai";
import { z } from "zod";
import dotenv from "dotenv";

dotenv.config();

console.log("OpenAI Base URL:", process.env.OPENAI_API_URL ?? "未设置");
console.log(
  "OpenAI API Key:",
  process.env.OPENAI_API_KEY ? "已设置" : "未设置",
);
// 初始化 OpenAI 兼容客户端（支持自定义 baseURL，如 DeepSeek、Qwen 等）
const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY ?? "",
  baseURL: `${process.env.OPENAI_API_URL}/coding-plan/v1`,
  headers: {
    // Authorization: `Bearer ${process.env.OPENAI_API_KEY ?? ""}`,
  },
});

// ─── 工具定义 ───────────────────────────────────────────────────────────────

/** 天气查询工具（模拟） */
const getWeatherTool = tool({
  description: "查询指定城市的当前天气",
  parameters: z.object({
    city: z.string().describe("城市名称，例如：北京、上海"),
  }),
  execute: async ({ city }) => {
    // 实际项目中替换为真实天气 API 调用
    const mockData: Record<string, object> = {
      北京: { temp: 28, condition: "晴", humidity: 40 },
      上海: { temp: 32, condition: "多云", humidity: 75 },
      广州: { temp: 35, condition: "雷阵雨", humidity: 90 },
    };
    return mockData[city] ?? { temp: 20, condition: "未知", humidity: 60 };
  },
});

/** 计算器工具 */
const calculatorTool = tool({
  description: "执行基础数学运算：加、减、乘、除",
  parameters: z.object({
    a: z.number().describe("第一个操作数"),
    b: z.number().describe("第二个操作数"),
    op: z.enum(["add", "sub", "mul", "div"]).describe("运算符"),
  }),
  execute: async ({ a, b, op }) => {
    switch (op) {
      case "add":
        return { result: a + b };
      case "sub":
        return { result: a - b };
      case "mul":
        return { result: a * b };
      case "div":
        return b === 0 ? { error: "除数不能为零" } : { result: a / b };
    }
  },
});

/** 时间查询工具 */
const getCurrentTimeTool = tool({
  description: "获取当前日期和时间",
  parameters: z.object({}),
  execute: async () => ({
    datetime: new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }),
    timezone: "Asia/Shanghai",
  }),
});

// ─── Agent 入口 ──────────────────────────────────────────────────────────────

async function runAgent(userMessage: string) {
  console.log(`\n用户: ${userMessage}`);
  console.log("─".repeat(50));

  const { text, toolCalls, toolResults, steps } = await generateText({
    model: openai("DeepSeek-V4-Flash"),
    tools: {
      getWeather: getWeatherTool,
      calculator: calculatorTool,
      getCurrentTime: getCurrentTimeTool,
    },
    // maxSteps > 1 启用多步工具调用（agentic loop）
    maxSteps: 5,
    system:
      "你是一个智能助手，能够查询天气、进行数学计算和获取当前时间。请用中文回答。",
    prompt: userMessage,
  });

  // 打印每一步的工具调用情况
  for (const step of steps) {
    if (step.toolCalls.length > 0) {
      for (const call of step.toolCalls) {
        console.log(
          `[工具调用] ${call.toolName}(${JSON.stringify(call.args)})`,
        );
      }
    }
    if (step.toolResults.length > 0) {
      for (const result of step.toolResults) {
        console.log(`[工具结果] ${JSON.stringify(result.result)}`);
      }
    }
  }

  console.log(`\nAssistant: ${text}`);
  return text;
}

// ─── 主函数 ──────────────────────────────────────────────────────────────────

async function main() {
  const questions = [
    "北京今天天气怎么样？",
    "现在几点了？顺便帮我算一下 1234 乘以 5678 等于多少？",
  ];

  for (const q of questions) {
    await runAgent(q);
    console.log();
  }
}

main().catch(console.error);
