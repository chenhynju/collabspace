"use client";
import { useEffect, useRef, useState } from "react";
export type MeetingDeviceSelection = { microphone?: string; camera?: string };
export default function MeetingDevices({
  active,
  selection,
  onChange,
}: {
  active: boolean;
  selection: MeetingDeviceSelection;
  onChange: (v: MeetingDeviceSelection) => void;
}) {
  const video = useRef<HTMLVideoElement>(null),
    tracks = useRef<MediaStreamTrack[]>([]),
    generation = useRef(0),
    pending = useRef(false),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [mic, setMic] = useState(false),
    [camera, setCamera] = useState(false);
  const stop = () => {
    for (const t of tracks.current) t.stop();
    tracks.current = [];
    if (video.current) video.current.srcObject = null;
    setMic(false);
    setCamera(false);
  };
  useEffect(() => {
    const current = ++generation.current;
    setBusy(false);
    if (!active) {
      stop();
      return;
    }
    const media = navigator.mediaDevices;
    if (!media) {
      setError("当前浏览器无法访问设备，请使用HTTPS或本机地址。");
      return;
    }
    let alive = true;
    const refresh = () => {
      void media
        .enumerateDevices()
        .then((rows) => {
          if (alive && generation.current === current)
            setDevices(rows.filter((d) => ["audioinput", "videoinput"].includes(d.kind)));
        })
        .catch(() => {
          if (alive) setError("设备列表读取失败，请检查浏览器权限。");
        });
    };
    refresh();
    media.addEventListener("devicechange", refresh);
    const close = () => {
      generation.current++;
      stop();
    };
    window.addEventListener("collabspace:logout", close);
    window.addEventListener("beforeunload", close);
    return () => {
      alive = false;
      generation.current++;
      media.removeEventListener("devicechange", refresh);
      window.removeEventListener("collabspace:logout", close);
      window.removeEventListener("beforeunload", close);
      stop();
    };
  }, [active]);
  async function preview(kind: "camera" | "microphone") {
    if (!active || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    const g = generation.current;
    try {
      const id = selection[kind];
      const constraints = {
        audio: kind === "microphone" ? (id ? { deviceId: { exact: id } } : true) : false,
        video: kind === "camera" ? (id ? { deviceId: { exact: id } } : true) : false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (g !== generation.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      for (const t of tracks.current.filter(
        (t) => t.kind === (kind === "camera" ? "video" : "audio"),
      ))
        t.stop();
      tracks.current = [
        ...tracks.current.filter((t) => t.kind !== (kind === "camera" ? "video" : "audio")),
        ...stream.getTracks(),
      ];
      if (kind === "camera") {
        if (video.current) video.current.srcObject = stream;
        setCamera(true);
      } else setMic(true);
      const rows = await navigator.mediaDevices.enumerateDevices();
      if (g === generation.current)
        setDevices(rows.filter((d) => ["audioinput", "videoinput"].includes(d.kind)));
    } catch (e: any) {
      if (g === generation.current)
        setError(
          e.name === "NotAllowedError"
            ? "设备权限被拒绝，请在浏览器设置中允许后重试。"
            : ["NotFoundError", "OverconstrainedError"].includes(e.name)
              ? "所选设备不可用，请重新选择设备。"
              : "设备测试失败，请检查是否被其他程序占用。",
        );
    } finally {
      pending.current = false;
      if (g === generation.current) setBusy(false);
    }
  }
  return (
    <section aria-label="入会设备检查" className="space-y-3 rounded-xl border bg-white p-4">
      <h2 className="font-medium">入会设备检查</h2>
      <p className="text-sm text-slate-500">
        预览仅在本机进行，不上传、不录制。加入会议前会停止预览，入会后仍需手动开启设备。
      </p>
      <div className="flex flex-wrap gap-3">
        {(["microphone", "camera"] as const).map((kind) => (
          <label key={kind} className="text-sm">
            {kind === "camera" ? "摄像头" : "麦克风"}
            <select
              aria-label={kind === "camera" ? "选择摄像头" : "选择麦克风"}
              value={selection[kind] || ""}
              disabled={!active || busy}
              onChange={(e) => {
                stop();
                onChange({ ...selection, [kind]: e.target.value || undefined });
              }}
              className="ml-2 rounded border p-2"
            >
              <option value="">系统默认</option>
              {devices
                .filter((d) => d.kind === (kind === "camera" ? "videoinput" : "audioinput"))
                .map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || "设备 " + (i + 1)}
                  </option>
                ))}
            </select>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          disabled={!active || busy}
          onClick={() => void preview("camera")}
          className="rounded border p-2"
        >
          预览摄像头
        </button>
        <button
          disabled={!active || busy}
          onClick={() => void preview("microphone")}
          className="rounded border p-2"
        >
          测试麦克风
        </button>
        <button
          disabled={!active || busy}
          onClick={() => {
            stop();
            setBusy(false);
          }}
          className="rounded border p-2"
        >
          停止设备测试
        </button>
      </div>
      <video
        ref={video}
        muted
        autoPlay
        playsInline
        className={camera ? "aspect-video max-h-56 rounded bg-slate-900" : "hidden"}
        aria-label="本机摄像头预览"
      />
      <p role="status">
        {mic ? "麦克风已捕获，本地测试中。" : "麦克风未开启。"}
        {camera ? "摄像头预览中。" : "摄像头未开启。"}
      </p>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
