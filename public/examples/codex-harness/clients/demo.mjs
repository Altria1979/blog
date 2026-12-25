import { runTurn } from "./client.mjs";

const result = await runTurn({
  prompt: "项目启动时从哪里加载配置？请列出入口文件和调用顺序，不要读取密钥或修改文件。",
  cwd: process.cwd(),
});
console.log(result.text);
