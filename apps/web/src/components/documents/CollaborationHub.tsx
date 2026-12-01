"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FileText,
  Network,
  FileSpreadsheet,
  Presentation,
  Upload,
  Search,
  ArrowUpRight,
  Plus,
  FolderOpen,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import { Button, Card, Input, Modal, Select, Field, Empty } from "@/components/ui";
import AssistantPanel from "./AssistantPanel";
import { assistantTools } from "./assistant-tools";
import { FilePicker } from "@/components/file-picker";
import { Sparkles, FolderClosed } from "lucide-react";
import { displayDate } from "@/lib/display-date";

const types = [
  {
    id: "DOCUMENT",
    name: "文档",
    hint: "富文本与 Markdown，按原格式打开",
    icon: FileText,
    color: "bg-indigo-50 text-indigo-600",
  },
  {
    id: "BOARD",
    name: "白板 / Mermaid",
    hint: "流程、架构与思维导图",
    icon: Network,
    color: "bg-violet-50 text-violet-600",
  },
  {
    id: "DOCX",
    name: "Word",
    hint: "文字、图片与排版",
    icon: FileText,
    color: "bg-blue-50 text-blue-600",
  },
  {
    id: "XLSX",
    name: "Excel",
    hint: "工作表、函数与数据",
    icon: FileSpreadsheet,
    color: "bg-emerald-50 text-emerald-600",
  },
  {
    id: "PPTX",
    name: "PowerPoint",
    hint: "幻灯片、形状与图片",
    icon: Presentation,
    color: "bg-orange-50 text-orange-600",
  },
];
type Resource = {
  id: string;
  title: string;
  kind: string;
  project: string;
  projectId: string;
  date: string;
  editor?: string;
  role?: string;
  href: string;
  fileId?: string;
};
const officeKind = (name: string) => name.split(".").pop()?.toUpperCase() || "DOCX";
const roleLabel = (role?: string) =>
  (
    ({ OWNER: "所有者", EDITOR: "可编辑", COMMENTER: "可评论", VIEWER: "只读" }) as Record<
      string,
      string
    >
  )[role || ""] ||
  role ||
  "—";
const message = (e: any) =>
  (
    ({
      OFFICE_NOT_CONFIGURED:
        "Office 在线编辑未启用：请启动 ONLYOFFICE DocumentServer 并配置服务端 OFFICE_* 环境变量。",
      UPLOADER_REQUIRED: "请上传者先开启此文件的在线编辑，再向你授权。",
      OFFICE_CREATE_CONFLICT: "该创建请求与已有内容不同，请关闭窗口后重新创建。",
      READ_ONLY: "你对该项目只有只读权限。",
      PROJECT_ARCHIVED: "项目已归档，不能新建内容。",
    }) as Record<string, string>
  )[e.response?.data?.code || ""] ||
  e.response?.data?.message ||
  e.message ||
  "操作失败，请检查权限或网络。";

type HubProps = { projectId?: string; initialKind?: string; initialView?: "files" | "assistant" };
export default function CollaborationHub(props: HubProps) {
  const scope = useAuthStore((s) => s.currentOrgId);
  return <HubContent key={scope + ":" + props.projectId + ":" + props.initialKind} {...props} />;
}
function HubContent({ projectId = "", initialKind = "ALL", initialView = "files" }: HubProps) {
  const [view, setView] = useState(initialView),
    [assistantOpened, setAssistantOpened] = useState(initialView === "assistant"),
    [assistantMode, setAssistantMode] = useState("summary");
  const showAssistant = (mode?: string) => {
    if (mode) setAssistantMode(mode);
    setAssistantOpened(true);
    setView("assistant");
  };
  const router = useRouter(),
    org = useAuthStore((s) => s.currentOrgId),
    orgs = useAuthStore((s) => s.organizations),
    me = useAuthStore((s) => s.user),
    hasPerm = useAuthStore((s) => s.hasPerm);
  const [projects, setProjects] = useState<any[]>([]),
    [resources, setResources] = useState<Resource[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [officeReady, setOfficeReady] = useState<boolean | null>(null),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState(initialKind === "DOCUMENTS" ? "DOCUMENT" : initialKind),
    [projectFilter, setProjectFilter] = useState(projectId),
    [reload, setReload] = useState(0);
  const [quickKind, setQuickKind] = useState(""),
    [quickUnknown, setQuickUnknown] = useState(false),
    quickBusy = useRef(false),
    quickOffice = useRef<{ key: string; id: string } | null>(null);
  const [create, setCreate] = useState(""),
    [project, setProject] = useState(""),
    [title, setTitle] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [createError, setCreateError] = useState("");
  const requestId = useRef(""),
    uploaded = useRef<{ file: File; org: string | null; project: string; id: string } | null>(null);
  useEffect(() => {
    setFilter(initialKind === "DOCUMENTS" ? "DOCUMENT" : initialKind);
    setProjectFilter(projectId);
    setCreate("");
  }, [org, projectId, initialKind]);
  useEffect(() => {
    let active = true;
    const abort = new AbortController(),
      headers = { "x-organization-id": org },
      options = { headers, signal: abort.signal };
    setResources([]);
    setProjects([]);
    setLoading(true);
    setError("");
    setOfficeReady(null);
    api
      .get("/office/status", options)
      .then((r) => {
        if (active) setOfficeReady(r.data.configured === true);
      })
      .catch(() => {
        if (active) setOfficeReady(null);
      });
    (async () => {
      try {
        const r = await api.get("/projects", options),
          list = Array.isArray(r.data) ? r.data : r.data.list || [];
        if (!active) return;
        setProjects(list);
        const selected = projectId ? list.filter((p: any) => p.id === projectId) : list,
          docs: Resource[] = [];
        let failed = false;
        if (projectId && !selected.length) {
          setError("项目不存在或没有访问权限。");
          return;
        }
        for (let i = 0; i < selected.length; i += 4) {
          const results = await Promise.allSettled(
            selected.slice(i, i + 4).map(async (p: any) => {
              const rows: any[] = [],
                seen = new Set<string>();
              for (let offset = 0; ; offset += 100) {
                const d = await api.get("/documents", {
                  ...options,
                  params: { projectId: p.id, offset, limit: 100 },
                });
                const fresh = d.data.filter((v: any) => !seen.has(v.id));
                if (!fresh.length) break;
                for (const v of fresh) {
                  seen.add(v.id);
                  rows.push(v);
                }
                if (d.data.length < 100) break;
              }
              return rows.map((v: any) => ({
                id: v.id,
                title: v.title,
                kind: v.kind === "OFFICE" ? officeKind(v.title) : v.kind,
                project: p.name,
                projectId: p.id,
                date: v.updated_at,
                editor: v.last_editor,
                role: v.role,
                href:
                  v.kind === "OFFICE"
                    ? "/office/" + v.id
                    : "/projects/" + p.id + "/documents/" + v.id,
              }));
            }),
          );
          if (!active) return;
          for (const result of results) {
            if (result.status === "fulfilled") docs.push(...result.value);
            else failed = true;
          }
        }
        const merged = new Map(docs.map((d) => [d.id, d]));
        if (hasPerm("file:manage"))
          try {
            const f = await api.get("/files", {
              ...options,
              params: projectId ? { projectId } : undefined,
            });
            for (const v of f.data.filter((v: any) => /\.(docx|xlsx|pptx)$/i.test(v.name))) {
              const id = v.officeId || "file:" + v.id,
                old = merged.get(id);
              merged.set(id, {
                id,
                title: old?.title || v.name,
                kind: officeKind(v.name),
                project: v.project?.name || "项目文件",
                projectId: v.projectId,
                date: v.lastEditedAt || old?.date || v.createdAt,
                editor:
                  v.lastEditor?.name ||
                  old?.editor ||
                  (v.officeRevision > 1 ? undefined : v.uploadedBy?.name),
                role:
                  old?.role ||
                  (v.officeId
                    ? "权限待确认"
                    : v.uploadedBy?.id === me?.id
                      ? "待开启协作"
                      : "请上传者开启"),
                href: v.officeId ? "/office/" + v.officeId : "",
                fileId: v.officeId ? undefined : v.id,
              });
            }
          } catch {
            failed = true;
          }
        if (active) {
          setResources(
            [...merged.values()].sort(
              (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
            ),
          );
          if (failed)
            setError("部分资源加载失败，可重新加载；当前只显示已成功加载且有权访问的内容。");
        }
      } catch {
        if (active) setError("协作内容加载失败，请检查网络或权限后重试。");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
      abort.abort();
    };
  }, [org, reload, projectId, hasPerm, me?.id]);
  const visible = resources.filter(
    (d) =>
      (!projectFilter || d.projectId === projectFilter) &&
      (filter === "ALL" ||
        (filter === "DOCUMENT" && ["DOCUMENT", "MARKDOWN"].includes(d.kind)) ||
        d.kind === filter) &&
      (d.title + " " + d.project).toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const start = (kind: string) => {
    setCreate(kind);
    setProject(
      projectId ||
        (activeProjects.some((project: any) => project.id === projectFilter)
          ? projectFilter
          : "") ||
        activeProjects[0]?.id ||
        "",
    );
    setTitle("");
    setFile(null);
    setCreateError("");
    requestId.current = "";
    uploaded.current = null;
  };
  const navigate = (href: string, scope: string | null) => {
    if (useAuthStore.getState().currentOrgId === scope) router.push(href);
  };
  const activeProjects = projects.filter((project: any) => project.status !== "ARCHIVED");
  const quickCreate = async (kind: string, targetProject?: string) => {
    if (quickBusy.current || quickUnknown || busy || loading) return;
    const preferredFilter = activeProjects.some((project: any) => project.id === projectFilter)
      ? projectFilter
      : "";
    const target =
      targetProject ||
      projectId ||
      preferredFilter ||
      (activeProjects.length === 1 ? activeProjects[0].id : "");
    if (!target) {
      setQuickKind(kind);
      return;
    }
    quickBusy.current = true;
    setBusy(true);
    setQuickKind("");
    setError("");
    const scope = org,
      headers = { "x-organization-id": scope };
    let opened = false;
    try {
      const name = types.find((t) => t.id === kind)?.name || "文档";
      let id: string;
      if (["DOCX", "XLSX", "PPTX"].includes(kind)) {
        const key = target + ":" + kind;
        if (quickOffice.current?.key !== key)
          quickOffice.current = { key, id: crypto.randomUUID() };
        const r = await api.post(
          "/office/create",
          {
            projectId: target,
            title: "未命名" + name,
            extension: kind.toLowerCase(),
            requestId: quickOffice.current!.id,
          },
          { headers },
        );
        id = r.data.id;
        navigate("/office/" + id, scope);
      } else {
        const r = await api.post(
          "/documents",
          { projectId: target, title: kind === "BOARD" ? "未命名白板" : "未命名文档", kind },
          { headers },
        );
        id = r.data.id;
        navigate("/projects/" + target + "/documents/" + id, scope);
      }
      opened = true;
    } catch (e: any) {
      if (useAuthStore.getState().currentOrgId === scope) {
        if (!e.response) {
          setQuickUnknown(true);
          setError("创建结果暂未确认，请重新加载列表后核对，避免重复新建。");
        } else setError(message(e));
      }
    } finally {
      if (!opened) {
        quickBusy.current = false;
        setBusy(false);
      }
    }
  };
  const open = async (d: Resource) => {
    if (d.href) return router.push(d.href);
    const scope = org;
    try {
      const r = await api.post(
        "/office/files/" + d.fileId + "/open",
        {},
        { headers: { "x-organization-id": scope } },
      );
      navigate("/office/" + r.data.id, scope);
    } catch (e) {
      if (useAuthStore.getState().currentOrgId === scope) setError(message(e));
    }
  };
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setCreateError("");
    const scope = org,
      headers = { "x-organization-id": scope };
    try {
      if (create === "IMPORT") {
        if (!file) throw Error("请选择文件。");
        if (file.size > 20 * 1024 * 1024) throw Error("文件不能超过20MB。");
        if (/\.(md|mmd|mermaid)$/i.test(file.name)) {
          const markdown = /\.md$/i.test(file.name),
            max = markdown ? 64000 : 32000;
          if (file.size > 200000) throw Error("源码文件不能超过200KB。");
          const source = new TextDecoder("utf-8", { fatal: true })
            .decode(await file.arrayBuffer())
            .replace(/\r\n?/g, "\n");
          if (source.length > max || source.includes("\0"))
            throw Error("源码过长或包含二进制内容。");
          const r = await api.post(
            "/documents",
            {
              projectId: project,
              title: file.name.slice(0, 160),
              kind: markdown ? "MARKDOWN" : "BOARD",
              source,
            },
            { headers },
          );
          navigate("/projects/" + project + "/documents/" + r.data.id, scope);
        } else {
          if (!hasPerm("file:manage"))
            throw Error("当前账号没有附件上传权限，可导入 Markdown 或 Mermaid 源码。");
          let id =
            uploaded.current?.file === file &&
            uploaded.current.org === scope &&
            uploaded.current.project === project
              ? uploaded.current.id
              : "";
          if (!id) {
            const form = new FormData();
            form.append("file", file);
            form.append("projectId", project);
            const r = await api.post("/files/upload", form, { headers });
            id = r.data.id;
            uploaded.current = { file, org: scope, project, id };
          }
          if (/\.(docx|xlsx|pptx)$/i.test(file.name)) {
            const r = await api.post("/office/files/" + id + "/open", {}, { headers });
            navigate("/office/" + r.data.id, scope);
          } else navigate("/files", scope);
        }
      } else if (["DOCX", "XLSX", "PPTX"].includes(create)) {
        requestId.current ||= crypto.randomUUID();
        const r = await api.post(
          "/office/create",
          {
            projectId: project,
            title,
            extension: create.toLowerCase(),
            requestId: requestId.current,
          },
          { headers },
        );
        navigate("/office/" + r.data.id, scope);
      } else {
        const r = await api.post(
          "/documents",
          { projectId: project, title, kind: create },
          { headers },
        );
        navigate("/projects/" + project + "/documents/" + r.data.id, scope);
      }
    } catch (e) {
      if (useAuthStore.getState().currentOrgId === scope) setCreateError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const scopedProject = projects.find((p) => p.id === projectId);
  return (
    <main className="page-enter mx-auto max-w-[1440px] space-y-6 px-4 py-8 md:px-10 md:py-10">
      <header className="flex flex-wrap items-end justify-between gap-5 border-b border-slate-300 pb-6">
        <div>
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="h-2 w-2 bg-indigo-600" />
            <p className="eyebrow">
              {orgs.find((o) => o.id === org)?.name} / {scopedProject?.name || "团队创作"}
            </p>
          </div>
          <h1 className="display-title mt-3 text-[2rem] leading-[1.08] text-slate-900 md:text-[2.55rem]">
            协作空间
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-slate-500">
            创建与管理文件，整理资料、翻译和发送项目邮件。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {projectId && (
            <Link
              href={"/projects/" + projectId}
              className="self-center px-3 text-xs font-medium text-slate-500 hover:text-indigo-700"
            >
              项目详情
            </Link>
          )}
          <Button
            variant="secondary"
            disabled={loading || busy || quickUnknown}
            onClick={() => start("IMPORT")}
          >
            <Upload size={16} /> 上传文件
          </Button>
          <Button disabled={loading || busy || quickUnknown} onClick={() => start("DOCUMENT")}>
            <Plus size={16} /> 新建
          </Button>
        </div>
      </header>
      <div
        aria-label="协作空间视图"
        className="flex w-fit gap-6 border-b border-slate-300"
      >
        <button
          type="button"
          aria-pressed={view === "files"}
          onClick={() => setView("files")}
          className={`relative inline-flex items-center gap-2 pb-3 text-sm font-medium transition ${
            view === "files" ? "text-slate-900" : "text-slate-500 hover:text-slate-900"
          }`}
        >
          <FolderClosed size={16} /> 文件协作
          {view === "files" ? (
            <span className="absolute inset-x-0 bottom-0 h-[2px] bg-indigo-600" />
          ) : null}
        </button>
        <button
          type="button"
          aria-pressed={view === "assistant"}
          onClick={() => showAssistant()}
          className={`relative inline-flex items-center gap-2 pb-3 text-sm font-medium transition ${
            view === "assistant" ? "text-slate-900" : "text-slate-500 hover:text-slate-900"
          }`}
        >
          <Sparkles size={16} /> AI 助手
          {view === "assistant" ? (
            <span className="absolute inset-x-0 bottom-0 h-[2px] bg-indigo-600" />
          ) : null}
        </button>
      </div>
      {assistantOpened && (
        <div hidden={view !== "assistant"}>
          <AssistantPanel
            key={assistantMode}
            initialMode={assistantMode}
            projectId={projectFilter}
            active={view === "assistant"}
            onProjectChange={setProjectFilter}
          />
        </div>
      )}
      <div hidden={view !== "files"} className="space-y-5">
        {officeReady === false ? (
          <div
            role="status"
            className="border-l-2 border-amber-600 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900"
          >
            Word / Excel / PowerPoint 在线编辑未启用：需要启动 ONLYOFFICE
            DocumentServer，并在服务端配置 OFFICE_PUBLIC_URL、OFFICE_INTERNAL_URL、OFFICE_JWT_SECRET
            和 OFFICE_CAPABILITY_SECRET。文档、白板与附件下载不受影响。
          </div>
        ) : null}
        <section
          aria-label="新建协作内容"
          className="grid grid-cols-2 gap-px overflow-hidden border border-slate-300 bg-slate-300 md:grid-cols-3 xl:grid-cols-5"
        >
          {types.map((t) => (
            <button
              key={t.id}
              aria-label={"新建 " + t.name}
              disabled={
                loading ||
                busy ||
                quickUnknown ||
                (officeReady === false && ["DOCX", "XLSX", "PPTX"].includes(t.id)) ||
                (["DOCX", "XLSX", "PPTX"].includes(t.id) && !hasPerm("file:manage"))
              }
              title={
                officeReady === false && ["DOCX", "XLSX", "PPTX"].includes(t.id)
                  ? "Office 在线编辑服务未配置"
                  : undefined
              }
              onClick={() => void quickCreate(t.id)}
              className="group bg-[var(--paper-raised)] p-4 text-left transition hover:bg-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className={"inline-flex rounded-sm p-2 " + t.color}>
                <t.icon size={20} />
              </span>
              <h2 className="mt-4 text-sm font-medium text-slate-900 transition group-hover:text-white">
                {t.name}
              </h2>
              <p className="mt-1 hidden text-xs leading-5 text-slate-500 transition group-hover:text-white/50 sm:block">
                {t.hint}
              </p>
            </button>
          ))}
        </section>
        <section
          className="bg-[var(--ink)] p-5 text-[var(--paper)] sm:p-6"
          aria-label="AI快捷工具"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="display-title flex items-center gap-2 text-xl">
              <Sparkles size={18} className="text-amber-300" /> 让资料继续变成成果
            </h2>
            <span className="text-[11px] uppercase tracking-[0.2em] text-white/35">
              AI Workbench
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
            {assistantTools.map((t) => (
              <button
                key={t.id}
                onClick={() => showAssistant(t.id)}
                className="flex items-center gap-3 border border-white/15 bg-white/5 p-3 text-left text-sm font-medium text-white/70 transition hover:border-white/40 hover:bg-white/10 hover:text-white"
              >
                <t.icon size={18} className="shrink-0 text-indigo-300" />
                {t.name}
              </button>
            ))}
          </div>
        </section>
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-5">
            <div>
              <p className="eyebrow">Index</p>
              <h2 className="display-title mt-1.5 text-xl text-slate-900">
                {scopedProject?.name || "全部协作内容"}
              </h2>
              <p className="mt-1 text-xs text-slate-500">最近编辑优先 · 仅显示你可访问的内容</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="relative">
                <Search size={16} className="absolute left-3 top-3 text-slate-400" />
                <Input
                  aria-label="搜索协作资源"
                  placeholder="搜索名称或项目"
                  className="pl-9"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <Button
                variant="ghost"
                onClick={() => {
                  setQuickUnknown(false);
                  quickBusy.current = false;
                  setLoading(true);
                  setReload((x) => x + 1);
                }}
                disabled={loading || busy}
              >
                重新加载
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 px-5 py-4">
            <Select
              className="!w-auto min-w-[160px]"
              aria-label="内容类型"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="ALL">全部类型</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
            <Select
              className="!w-auto min-w-[160px]"
              aria-label="筛选所属项目"
              value={projectFilter}
              disabled={!!projectId}
              onChange={(e) => setProjectFilter(e.target.value)}
            >
              <option value="">全部项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <span className="ml-auto self-center text-xs text-slate-400">{visible.length} 项</span>
          </div>
          {error && (
            <p role="alert" className="mx-5 mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
              {error}
            </p>
          )}
          {loading ? (
            <p role="status" className="p-10 text-center text-sm text-slate-500">
              正在加载协作内容…
            </p>
          ) : !visible.length ? (
            <div className="p-6">
              <Empty
                text={query ? "没有匹配的内容。" : "暂无可访问内容，从上方选择类型开始创作。"}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[740px] text-left text-sm">
                <thead className="border-b border-slate-300 bg-slate-50 text-[11px] uppercase tracking-[0.14em] text-slate-500">
                  <tr>
                    {["名称", "类型", "所属项目", "最近编辑人", "编辑时间", "权限"].map((h) => (
                      <th key={h} className="px-5 py-3 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visible.map((d) => {
                    const t =
                      types.find((t) => t.id === (d.kind === "MARKDOWN" ? "DOCUMENT" : d.kind)) ||
                      types[0];
                    return (
                      <tr key={d.id} className="transition hover:bg-white/70">
                        <td className="px-5 py-4">
                          <span className="contents">
                            {d.href ? (
                              <Link
                                href={d.href}
                                className="flex w-full items-center gap-3 text-left font-medium"
                              >
                                <span className={"rounded-sm p-2 " + t.color}>
                                  <t.icon size={18} />
                                </span>
                                <span className="max-w-[340px] truncate">{d.title}</span>
                                <ArrowUpRight size={14} className="shrink-0 text-slate-400" />
                              </Link>
                            ) : (
                              <button
                                onClick={() => void open(d)}
                                className="flex w-full items-center gap-3 text-left font-medium"
                              >
                                <span className={"rounded-sm p-2 " + t.color}>
                                  <t.icon size={18} />
                                </span>
                                <span className="max-w-[340px] truncate">{d.title}</span>
                                <ArrowUpRight size={14} className="shrink-0 text-slate-400" />
                              </button>
                            )}
                          </span>
                        </td>
                        <td className="px-5 py-4 text-slate-500">
                          {d.kind === "MARKDOWN" ? "文档 · Markdown" : t.name}
                        </td>
                        <td className="px-5 py-4 text-slate-500">{d.project}</td>
                        <td className="px-5 py-4 text-slate-500">{d.editor || "历史作者未记录"}</td>
                        <td className="whitespace-nowrap px-5 py-4 text-slate-500">
                          {displayDate(d.date)}
                        </td>
                        <td className="px-5 py-4">
                          <span className="whitespace-nowrap rounded-sm border border-slate-300 px-2 py-1 text-[11px] text-slate-600">
                            {roleLabel(d.role)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        {!projectId && (
          <section>
            <p className="eyebrow">Projects</p>
            <h2 className="display-title mt-1.5 text-xl text-slate-900">按项目进入</h2>
            <div className="mt-3 grid gap-2 md:grid-cols-3">
              {projects.map((p) => (
                <Link
                  key={p.id}
                  href={"/projects/" + p.id + "/content"}
                  className="group flex items-center justify-between border border-slate-300 bg-white/60 p-4 text-sm transition hover:border-slate-900 hover:bg-white"
                >
                  <span className="flex items-center gap-2 font-medium text-slate-800">
                    <FolderOpen size={17} className="text-indigo-600" />
                    {p.name}
                  </span>
                  <ArrowUpRight
                    size={15}
                    className="text-slate-400 transition group-hover:text-indigo-600"
                  />
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
      <Modal open={!!quickKind} onClose={() => !busy && setQuickKind("")} title="选择存放项目">
        <div className="space-y-3">
          <p className="text-sm text-slate-500">选择项目后直接打开编辑器。</p>
          {activeProjects.length ? (
            <div className="grid gap-2">
              {activeProjects.map((p: any) => (
                <Button
                  key={p.id}
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void quickCreate(quickKind, p.id)}
                >
                  {p.name}
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              暂无可访问项目，请先创建项目或请负责人授予访问权限。
            </p>
          )}
        </div>
      </Modal>
      <Modal
        open={!!create}
        onClose={() => !busy && setCreate("")}
        title={create === "IMPORT" ? "上传已有文件" : "新建协作内容"}
      >
        <form className="space-y-4" onSubmit={submit}>
          {create !== "IMPORT" && (
            <fieldset>
              <legend className="mb-2 text-xs font-medium text-slate-600">内容类型</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {types.map((t) => (
                  <button
                    type="button"
                    key={t.id}
                    aria-pressed={create === t.id}
                    disabled={
                      busy || (["DOCX", "XLSX", "PPTX"].includes(t.id) && !hasPerm("file:manage"))
                    }
                    onClick={() => {
                      setCreate(t.id);
                      requestId.current = "";
                      setCreateError("");
                    }}
                    className={
                      "flex items-center gap-2 rounded-xl border p-3 text-left text-xs disabled:opacity-40 " +
                      (create === t.id
                        ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                        : "border-slate-200 hover:bg-slate-50")
                    }
                  >
                    <t.icon size={18} />
                    {t.name}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          <Field label="所属项目">
            <Select
              aria-label="所属项目"
              required
              value={project}
              disabled={busy || !!projectId}
              onChange={(e) => {
                setProject(e.target.value);
                requestId.current = "";
              }}
            >
              <option value="">选择项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          {create === "IMPORT" ? (
            <div>
              <p className="mb-2 text-xs font-medium text-slate-600">选择文件</p>
              <FilePicker
                key={create}
                label="上传已有文件"
                accept={hasPerm("file:manage") ? undefined : ".md,.mmd,.mermaid"}
                required
                disabled={busy}
                onFile={(f) => {
                  setFile(f);
                  uploaded.current = null;
                }}
              />
              <p className="mt-2 text-xs leading-5 text-slate-500">
                Markdown、Mermaid 和 Office
                上传后进入对应编辑器；其他文件进入附件管理。最大20MB，源码文件最大200KB。
              </p>
            </div>
          ) : (
            <Field label="名称">
              <Input
                aria-label="新内容标题"
                required
                maxLength={150}
                value={title}
                disabled={busy}
                onChange={(e) => {
                  setTitle(e.target.value);
                  requestId.current = "";
                }}
              />
              {["DOCX", "XLSX", "PPTX"].includes(create) && (
                <p className="mt-2 text-xs text-slate-500">
                  自动创建空白 .{create.toLowerCase()} 文件，打开后即可编辑。
                </p>
              )}
            </Field>
          )}
          {!projects.length && (
            <p className="text-sm text-slate-500">先创建项目，或请负责人授予项目访问权限。</p>
          )}
          {createError && (
            <p role="alert" className="text-sm text-red-700">
              {createError}
            </p>
          )}
          <Button disabled={busy || !project}>
            {busy ? "正在处理…" : create === "IMPORT" ? "上传并打开" : "创建并打开"}
          </Button>
        </form>
      </Modal>
    </main>
  );
}
