"use client";
import Link from "next/link";
import { getProviders, signIn } from "next-auth/react";
import { useEffect, useState, type FormEvent } from "react";
import { Brand, Icon } from "@/practice/icons";
import { Landscape } from "@/practice/landscape";
import { api, RequestFailure } from "@/practice/cloud";
import { Notice } from "@/practice/ui";
import { registerSchema } from "@/lib/auth-validation";

function signInIssue(error?: string | null, status?: number) {
  if (error === "RateLimited" || status === 429) return "尝试次数较多，请稍后重试";
  if (error === "ServiceUnavailable" || !error || (status ?? 0) >= 500)
    return "登录服务暂时无法访问，可先在本机练习。";
  if (error === "CredentialsSignin") return "邮箱或密码不正确，请检查后再试";
  if (error.startsWith("OAuth") || error === "AccessDenied")
    return "未能登录。第三方登录仅支持此前已绑定的账号。";
  return "登录未完成，请稍后重试或返回本机练习。";
}
export function AuthForm({ mode }: { mode: "register" | "login" }) {
  const registering = mode === "register";
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [providers, setProviders] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    getProviders()
      .then((data) => {
        if (data) setProviders(Object.values(data).filter((x) => x.type === "oauth"));
        const error = new URLSearchParams(location.search).get("error");
        if (error) setIssue(signInIssue(error));
      })
      .catch(() => setIssue("登录服务暂时无法访问，可先在本机练习。"));
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setIssue("");
    let registered = false;
    try {
      const fields = Object.fromEntries(new FormData(e.currentTarget));
      if (registering) {
        const parsed = registerSchema.safeParse(fields);
        if (!parsed.success) {
          setIssue(parsed.error.issues[0]?.message ?? "请检查填写的信息");
          return;
        }
        await api("auth/register", "POST", parsed.data);
        registered = true;
      }
      const result = await signIn("credentials", {
        email: fields.email,
        password: fields.password,
        redirect: false,
      });
      if (!result?.ok || result.error) {
        setIssue(registered ? "注册成功，请稍后直接登录" : signInIssue(result?.error, result?.status));
        return;
      }
      // Use a single fresh document for the new identity. A second in-flight
      // route refresh can otherwise undo the user’s first navigation.
      window.location.replace("/");
    } catch (err) {
      setIssue(
        err instanceof RequestFailure
          ? err.message
          : registered
            ? "账号已创建，请稍后登录"
            : "服务暂时不可用，请稍后再试",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-wrap">
      <div className="auth card">
        <div className="cover">
          <Landscape />
          <Link prefetch={false} href="/">
            <Brand />
          </Link>
        </div>
        <section className="auth-inner">
          <h1>{registering ? "创建账号" : "欢迎回来"}</h1>
          <p>登录后可查看云端练习。访客录音仍保留在本机，不会自动上传。</p>
          <form className="stack" onSubmit={submit}>
            {registering && (
              <label>
                昵称
                <input name="name" autoComplete="nickname" maxLength={40} required />
              </label>
            )}
            <label>
              邮箱
              <input name="email" autoComplete="email" type="email" required maxLength={254} />
            </label>
            <label>
              密码
              <input
                name="password"
                type="password"
                autoComplete={registering ? "new-password" : "current-password"}
                minLength={registering ? 8 : 1}
                maxLength={72}
                required
              />
            </label>
            {registering && <small>至少 8 个字符，包含英文字母和数字，最多 72 字节。</small>}
            <Notice text={issue} />
            <button className="primary" disabled={busy}>
              {busy ? "处理中…" : registering ? "注册并登录" : "登录"}
              <Icon name="next" size={18} />
            </button>
          </form>
          {!registering &&
            providers.map((p) => (
              <button
                key={p.id}
                className="soft"
                disabled={busy}
                onClick={() => void signIn(p.id, { callbackUrl: "/" })}
              >
                使用已绑定的 {p.name} 登录
              </button>
            ))}
          <div className="row apart small">
            <Link prefetch={false} href="/">
              返回本机练习
            </Link>
            <Link prefetch={false} href={registering ? "/login" : "/register"}>
              {registering ? "已有账号，去登录" : "注册新账号"}
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
