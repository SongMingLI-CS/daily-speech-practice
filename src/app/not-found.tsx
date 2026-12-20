import Link from "next/link";
import { Brand } from "@/practice/icons";
export default function NotFound() {
  return (
    <main className="auth-wrap">
      <div className="card auth auth-inner">
        <Brand />
        <h1>没有找到这页</h1>
        <p>链接已失效或页面已移到其他位置。</p>
        <Link className="primary" href="/">
          返回练习
        </Link>
      </div>
    </main>
  );
}
