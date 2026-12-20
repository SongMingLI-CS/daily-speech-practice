import { useState } from "react";
import type { AssessmentStatusPayload } from "@/types/assessment";
import { api, assessment, RequestFailure, type Unfinished } from "./cloud";
import type { StudioStore } from "./storage";
import { Notice, Sheet } from "./ui";
import { Icon } from "./icons";

type Props = {
  items: Unfinished[];
  more: boolean;
  refresh: () => Promise<void>;
  statusChanged: (id: number, status: AssessmentStatusPayload) => void;
  forget: (id: number) => void;
  store: StudioStore;
  changed: () => Promise<void>;
};

export function IncompleteList({ items, more, refresh, statusChanged, forget, store, changed }: Props) {
  const [selection, setSelection] = useState<Unfinished | null>(null);
  const [status, setStatus] = useState<AssessmentStatusPayload | null>(null);
  const [loading, setLoading] = useState(false),
    [issue, setIssue] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  function close() {
    if (!loading) {
      setSelection(null);
      setConfirming(false);
      setIssue("");
      setStatus(null);
    }
  }
  async function run(item: Unfinished, action: "open" | "retry" | "cancel") {
    if (loading) return;
    setLoading(true);
    setIssue("");
    setSelection(item);
    const { exerciseId, attemptId } = item;
    try {
      if (action === "cancel") {
        const result = await api<{ status: AssessmentStatusPayload | null }>("assessments", "DELETE", {
          exerciseId,
          attemptId,
        });
        if (result.status) statusChanged(exerciseId, result.status);
        else forget(exerciseId);
        try {
          await store.resetSubmission({ attemptId });
          await changed();
        } catch {
          setConfirming(false);
          setStatus(null);
          setIssue("已撤回云端提交。本机副本状态未能更新，可重新打开记录处理。");
          return;
        } finally {
          await refresh();
        }
        setConfirming(false);
        setSelection(null);
        setStatus(null);
        return;
      }
      const value =
        action === "retry"
          ? await api<AssessmentStatusPayload>("assessments", "POST", { exerciseId, attemptId })
          : await assessment(exerciseId);
      if (!value || value.attemptId !== attemptId || value.status === "completed") {
        setSelection(null);
        await refresh();
        return;
      }
      setStatus(value);
      if (action === "retry" || value.status !== "failed") statusChanged(exerciseId, value);
    } catch (error) {
      setIssue(error instanceof RequestFailure ? error.message : "暂时无法处理，请刷新状态后再试。");
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="unfinished">
      <div className="row apart">
        <h3>尚未完成的评分</h3>
        <button
          className="text-btn"
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true);
            try {
              await refresh();
            } finally {
              setRefreshing(false);
            }
          }}
        >
          <Icon name="repeat" size={16} />
          刷新状态
        </button>
      </div>
      {items.map((item) => (
        <button className="task-row" key={item.attemptId} onClick={() => void run(item, "open")}>
          <span className="grow">
            <b>{item.title}</b>
            <small>
              {item.day}
              {item.hasResult ? " · 上次成绩已保留" : ""}
            </small>
          </span>
          <span className={"chip" + (item.state === "failed" ? " draft" : "")}>
            {item.state === "failed" ? "未完成" : item.state === "pending" ? "等待处理" : "转写中"}
          </span>
          <Icon name="more" size={16} />
        </button>
      ))}
      {more && <p className="small muted">这里显示最近 20 个任务。处理后可刷新查看其余任务。</p>}
      {selection && (
        <Sheet title={selection.title} close={close}>
          <p className="muted small">
            {selection.day} 提交
            {status ? ` · 已尝试 ${status.attempts} / ${status.maxAttempts} 次` : ""}
          </p>
          {loading && <p role="status">正在处理…</p>}
          <Notice text={issue} />
          {status && !confirming && (
            <>
              <p>
                {status.status === "failed"
                  ? status.error
                  : "正在等待云端处理，可离开页面，稍后刷新查看。"}
              </p>
              {selection.hasResult && (
                <p className="small muted">上一次有效成绩与录音仍可在云端成绩中查看。</p>
              )}
              <div className="row sheet-actions">
                <button className="text-btn red" disabled={loading} onClick={() => setConfirming(true)}>
                  撤回这次提交
                </button>
                {status.retryable && (
                  <button
                    className="primary"
                    disabled={loading}
                    onClick={() => void run(selection, "retry")}
                  >
                    重试评分
                  </button>
                )}
              </div>
            </>
          )}
          {confirming && (
            <>
              <p className="warning">
                撤回后会停止采用本次结果，并排队清理本次云端录音。已经发往转写服务的请求无法收回。本机副本和之前的有效成绩会保留。
              </p>
              <div className="row sheet-actions">
                <button className="soft" disabled={loading} onClick={() => setConfirming(false)}>
                  取消
                </button>
                <button
                  className="danger"
                  disabled={loading}
                  onClick={() => void run(selection, "cancel")}
                >
                  确认撤回
                </button>
              </div>
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}
