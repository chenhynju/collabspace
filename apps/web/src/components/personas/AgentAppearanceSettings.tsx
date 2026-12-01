"use client";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import { Button } from "@/components/ui";
import type { CharacterPreset } from "@collabspace/protocol/personas";
type Appearance = { presetId: string; revision: number; catalog: CharacterPreset[] };
export function AgentAppearanceSettings() {
  const org = useAuthStore((s) => s.currentOrgId),
    user = useAuthStore((s) => s.user?.id);
  return <AppearanceSession key={`${org}:${user}`} org={org} />;
}
function AppearanceSession({ org }: { org: string | null }) {
  const [data, setData] = useState<Appearance | null>(null),
    [selected, setSelected] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState<"all" | "male" | "female">("all");
  const controller = useRef<AbortController | null>(null),
    alive = useRef(true);
  const load = async (signal: AbortSignal) => {
    const r = await api.get("/voice/persona/agent", { signal });
    if (signal.aborted || !alive.current) return;
    setData(r.data);
    setSelected(
      r.data.catalog.some((c: CharacterPreset) => c.id === r.data.presetId) ? r.data.presetId : "",
    );
    setNotice("");
  };
  useEffect(() => {
    alive.current = true;
    const c = new AbortController();
    controller.current = c;
    void load(c.signal).catch(() => {
      if (!c.signal.aborted) setNotice("Agent形象配置加载失败，请检查API和迁移版本。");
    });
    return () => {
      alive.current = false;
      c.abort();
      controller.current?.abort();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const current = data?.catalog.find((c) => c.id === selected);
  const refresh = async () => {
    setBusy(true);
    const c = new AbortController();
    controller.current = c;
    try {
      await load(c.signal);
    } catch {
      if (!c.signal.aborted) setNotice("刷新失败，请检查网络");
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const save = async () => {
    if (!data || !current || busy) return;
    setBusy(true);
    const c = new AbortController();
    controller.current = c;
    try {
      const r = await api.put(
        "/voice/persona/agent",
        { presetId: selected, mode: "preset", revision: data.revision },
        { signal: c.signal },
      );
      if (c.signal.aborted || !alive.current) return;
      setData({ ...data, ...r.data });
      setNotice("已保存当前组织的Agent形象配置。");
      window.dispatchEvent(
        new CustomEvent("collabspace:persona-config-changed", {
          detail: { org, revision: r.data.revision },
        }),
      );
    } catch (e: any) {
      if (!c.signal.aborted) setNotice(e.response?.data?.message || "保存失败，请刷新后重试");
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  return (
    <section
      aria-label="后台Agent形象配置"
      className="mb-4 space-y-3 rounded-xl border bg-white p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">协作助手的静态形象</h2>
          <p className="mt-1 text-xs text-slate-500">
            当前组织的固定外观预设；不改变真人同事身份或权限。
          </p>
        </div>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void refresh()}>
          刷新形象配置
        </Button>
      </div>
      {data && (
        <>
          <p className="text-xs text-slate-500">
            {data.catalog.length}款原创静态外观稿 · 男
            {data.catalog.filter((c) => c.gender === "male").length}款 / 女
            {data.catalog.filter((c) => c.gender === "female").length}款 · 配置版本 {data.revision}
          </p>
          <div className="flex flex-wrap gap-2" aria-label="形象筛选">
            {(["all", "male", "female"] as const).map((g) => (
              <button
                key={g}
                type="button"
                className={
                  "rounded-full border px-3 py-1 text-xs " +
                  (filter === g ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "bg-white")
                }
                aria-pressed={filter === g}
                disabled={busy}
                onClick={() => setFilter(g)}
              >
                {g === "all" ? "全部" : g === "male" ? "男款" : "女款"}
              </button>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-[1fr_240px]">
            <fieldset
              disabled={busy}
              className="grid max-h-[600px] auto-rows-max content-start grid-cols-2 gap-3 overflow-auto pr-1 sm:grid-cols-3 xl:grid-cols-4"
            >
              <legend className="sr-only">固定形象预设</legend>
              {data.catalog
                .filter((c) => filter === "all" || c.gender === filter)
                .map((c) => (
                  <label
                    key={c.id}
                    className={
                      "cursor-pointer overflow-hidden rounded-xl border-2 bg-slate-50 " +
                      (selected === c.id
                        ? "border-indigo-500"
                        : "border-transparent hover:border-indigo-200")
                    }
                  >
                    <div className="relative aspect-[4/5]">
                      <Image
                        src={c.poster}
                        alt={c.name + "原创静态形象"}
                        fill
                        sizes="(max-width:640px) 40vw, 160px"
                        className="object-cover object-top"
                      />
                    </div>
                    <span className="flex items-center gap-2 p-2 text-xs">
                      <input
                        type="radio"
                        name="agent-preset"
                        aria-label={"选择形象 " + c.name}
                        checked={selected === c.id}
                        onChange={() => {
                          setSelected(c.id);
                          setNotice("预览已切换，保存后才对本组织的Agent生效。");
                        }}
                      />
                      {c.name}
                      {data.presetId === c.id && (
                        <span className="ml-auto text-indigo-600">当前</span>
                      )}
                    </span>
                  </label>
                ))}
            </fieldset>
            <div className="space-y-3">
              {current && (
                <>
                  <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-violet-50">
                    <Image
                      src={current.poster}
                      alt={"待保存形象 " + current.name}
                      fill
                      sizes="240px"
                      className="object-cover object-top"
                    />
                  </div>
                  <strong>{current.name}</strong>
                  <p className="text-xs text-slate-500">{current.description}</p>
                  <Button size="sm" disabled={busy} onClick={() => void save()}>
                    保存Agent形象
                  </Button>
                  <p className="text-xs text-slate-500">
                    {selected === data.presetId ? "与当前保存的形象一致" : "此预览尚未保存"}
                  </p>
                </>
              )}
              <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
                这些是静态外观预设，可动3D、表情和捏脸需要对应模型资产，当前尚未启用。
              </p>
            </div>
          </div>
        </>
      )}
      {notice && (
        <p role="status" className="text-xs">
          {notice}
        </p>
      )}
    </section>
  );
}
