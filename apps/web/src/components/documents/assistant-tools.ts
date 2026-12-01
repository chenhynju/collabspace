import { FileText, ListChecks, Languages, Mail } from "lucide-react";
export const assistantTools = [
  { id: "summary", name: "生成摘要", hint: "提炼要点与风险", icon: FileText },
  { id: "actions", name: "提取行动项", hint: "明确任务与负责人", icon: ListChecks },
  { id: "translate-en", name: "中译英", hint: "中文转为英文", icon: Languages },
  { id: "translate-zh", name: "英译中", hint: "英文转为中文", icon: Languages },
  { id: "email", name: "写邮件", hint: "编写、预览与发送", icon: Mail },
];
