"use client";
import { Brand } from "@/practice/icons";
export default function Error({ reset }: { reset: () => void }) {
  return (
    <main className="auth-wrap">
      <div className="card auth auth-inner">
        <Brand />
        <h1>暂时无法打开页面</h1>
        <p>请稍后重试。已保存的录音会保留在本机。</p>
        <button className="primary" onClick={reset}>
          重新加载
        </button>
      </div>
    </main>
  );
}
