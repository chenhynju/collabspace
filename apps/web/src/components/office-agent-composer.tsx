"use client";

import { useEffect, useRef, useState } from "react";
import { WandSparkles } from "lucide-react";
import { api } from "@/lib/api";
import { Button, inputCls } from "@/components/ui";
import { OfficeDocxProposal } from "@/components/office-docx-proposal";
import { DictationInput } from "@/components/voice/DictationInput";

export function OfficeAgentComposer({
  projectId,
  docx,
  active,
}: {
  projectId: string;
  docx?: Omit<React.ComponentProps<typeof OfficeDocxProposal>, "instruction">;
  active: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [before, setBefore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function polish() {
    if (request.current || !draft.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    setSuggestion("");
    try {
      const { data } = await api.post(
        "/assistant/generate",
        { projectId, text: draft, mode: "polish-prompt" },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (
        data.incomplete ||
        typeof data.text !== "string" ||
        !data.text.trim() ||
        data.text.length > 4000
      ) {
        setError("润色结果不完整，请缩短草稿后重试。");
        return;
      }
      setSuggestion(data.text);
    } catch {
      if (!controller.signal.aborted) setError("润色暂不可用，请检查 DeepSeek 配置或稍后重试。");
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <aside aria-label="Office AI 协作" className="space-y-3 rounded-xl border bg-white p-4">
      <h2 className="font-semibold">AI 协作</h2>
      <label className="block text-sm">
        提示词草稿
        <textarea
          className={inputCls + " mt-1 w-full"}
          value={draft}
          maxLength={4000}
          rows={5}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <DictationInput
        projectId={projectId}
        active={active}
        onBusyChange={setDictating}
        onTranscript={(text) => setDraft((value) => [value, text].filter(Boolean).join("\n").slice(0, 4000))}
      />
      <Button type="button" variant="secondary" disabled={busy || dictating || !draft.trim()} onClick={polish}>
        <WandSparkles aria-hidden="true" className="mr-2 size-4" />
        {busy ? "润色中…" : "润色提示词"}
      </Button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {suggestion && (
        <div className="space-y-2">
          <p className="text-sm">采用会替换当前草稿，可还原。</p>
          <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm">{suggestion}</p>
          <Button
            type="button"
            onClick={() => {
              setBefore(draft);
              setDraft(suggestion);
              setSuggestion("");
            }}
          >
            采用建议
          </Button>
        </div>
      )}
      {before !== null && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setDraft(before);
            setBefore(null);
          }}
        >
          还原草稿
        </Button>
      )}
      {docx && <OfficeDocxProposal {...docx} instruction={draft} />}
    </aside>
  );
}
