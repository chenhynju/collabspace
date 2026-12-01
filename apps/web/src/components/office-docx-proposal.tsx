"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui";

type Paragraph = { index: number; text: string };
type Selection = { versionId: string; revision: number; paragraphs: Paragraph[] };
type Proposal = { revision: number; before: string; after: string; proposal: string };

export function OfficeDocxProposal({
  documentId,
  versionId,
  instruction,
  canApply,
}: {
  documentId: string;
  versionId: string;
  instruction: string;
  canApply: boolean;
}) {
  const [selection, setSelection] = useState<Selection>();
  const [paragraph, setParagraph] = useState<number>();
  const [proposal, setProposal] = useState<Proposal>();
  const [copyId, setCopyId] = useState("");
  const [appliedRevision, setAppliedRevision] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const endpoint = "/office/" + documentId + "/agent";

  async function run(action: (signal: AbortSignal) => Promise<void>, failure: string) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      await action(controller.signal);
    } catch {
      if (!controller.signal.aborted) setError(failure);
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section aria-label="DOCX 段落修改" className="space-y-3 border-t pt-3">
      <Button
        type="button"
        variant="secondary"
        disabled={busy || !versionId}
        onClick={() =>
          void run(async (signal) => {
            const { data } = await api.get(endpoint + "/paragraphs", { params: { versionId }, signal });
            if (signal.aborted) return;
            setSelection({ versionId, ...data });
            setParagraph(undefined);
            setProposal(undefined);
            setCopyId("");
            setAppliedRevision(undefined);
          }, "无法读取已保存版本的段落，请确认文件权限和格式。")
        }
      >
        读取已保存段落
      </Button>
      {selection && (
        <>
          <p className="text-sm text-slate-600">
            已保存版本 v{selection.revision}。可确认写回或另存私有副本。
          </p>
          {selection.versionId !== versionId && (
            <p className="text-sm text-amber-800">原文件已有新版本。可重新读取，也可按当前预览另存。</p>
          )}
          {selection.paragraphs.length ? (
            <fieldset disabled={busy} className="max-h-48 space-y-1 overflow-auto">
              <legend className="text-sm font-medium">选择要修改的段落</legend>
              {selection.paragraphs.map((item) => (
                <label key={item.index} className="flex items-start gap-2 rounded border p-2 text-sm">
                  <input
                    type="radio"
                    name="office-agent-paragraph"
                    checked={paragraph === item.index}
                    onChange={() => {
                      setParagraph(item.index);
                      setProposal(undefined);
                      setCopyId("");
                      setAppliedRevision(undefined);
                    }}
                  />
                  <span className="min-w-0 break-words">{item.text}</span>
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="text-sm text-slate-600">当前版本没有支持的正文段落。</p>
          )}
          <Button
            type="button"
            disabled={busy || paragraph === undefined || !instruction.trim() || instruction.length > 1500}
            onClick={() =>
              void run(async (signal) => {
                const { data } = await api.post(endpoint + "/propose", {
                  versionId: selection.versionId,
                  paragraph,
                  instruction,
                }, { signal });
                if (signal.aborted) return;
                setProposal(data);
                setCopyId("");
                setAppliedRevision(undefined);
              }, "未生成可用的段落提案。请检查权限、修改要求及 DeepSeek 配置。")
            }
          >
            生成段落修改预览
          </Button>
          <p className="text-xs text-slate-600">提交选中段落和修改要求给 DeepSeek。修改要求最多 1500 字。</p>
        </>
      )}
      {proposal && (
        <div className="space-y-2 rounded-lg border p-3 text-sm">
          <h3 className="font-medium">段落差异 · v{proposal.revision}</h3>
          <p className="break-words bg-red-50 p-2">改前　{proposal.before}</p>
          <p className="break-words bg-emerald-50 p-2">改后　{proposal.after}</p>
          {appliedRevision !== undefined ? (
            <p role="status">已写回原文件 · v{appliedRevision}</p>
          ) : (
            <Button
              type="button"
              disabled={busy || !canApply}
              onClick={() => void run(async (signal) => {
                const { data } = await api.post(endpoint + "/apply", {
                  proposal: proposal.proposal,
                  after: proposal.after,
                }, { signal });
                if (!signal.aborted) setAppliedRevision(data.revision);
              }, "未确认写回。若原文件版本已改变，请重新读取段落后生成预览；也可另存副本。")}
            >
              确认写回原文件
            </Button>
          )}
          {!canApply && appliedRevision === undefined && (
            <p className="text-slate-600">请保存并退出原文件编辑，等其他编辑会话结束后再写回。</p>
          )}
          {copyId ? (
            <a
              className="inline-block text-indigo-700 underline"
              href={"/office/" + encodeURIComponent(copyId)}
              target="_blank"
              rel="noopener noreferrer"
            >
              在新标签页打开修改副本
            </a>
          ) : (
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async (signal) => {
                  const { data } = await api.post(endpoint + "/copy", {
                    proposal: proposal.proposal,
                    after: proposal.after,
                  }, { signal });
                  if (!signal.aborted) setCopyId(data.id);
                }, "副本尚未确认。可用当前预览重试；若已过期，请重新生成预览。")
              }
            >
              确认并另存私有副本
            </Button>
          )}
        </div>
      )}
      {busy && <p role="status" className="text-sm text-slate-600">处理中…</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
