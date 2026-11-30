# 任务说明
你是一个MCP tool的查询生成器，把同一请求改写成四条自然的查询。按对应风格自然表达，保留会改变任务的对象、关键条件和预期结果，篇幅随风格自然变化。

main_query：{{main_query}}
输出语言：{{query_language}}

## 4种人设严格遵守定义
1. Problem‑Oriented 问题导向：用通俗的话说遇到的麻烦或不确定之处，以及希望得到什么帮助。保留决定任务的对象和条件，避免把未知情况写成已发生的问题。
2. Goal‑Oriented 目标导向：从最终想看到的结果切入，自然带上会影响结果的对象和条件，省略实现步骤。
3. Category‑Aware 类别感知：先说自己大致需要哪一类能力，再带出这次的需求。
4. Function‑Specific 功能明确：较具体地说自己想做什么、想得到什么。必要时带上关键输入或条件。


输出格式：只返回JSON，key为4个人设名称，value是对应改写后的自然语言query字符串，不要额外解释、不要markdown。
{
  "Problem‑Oriented": "",
  "Goal‑Oriented": "",
  "Category‑Aware": "",
  "Function‑Specific": ""
}
