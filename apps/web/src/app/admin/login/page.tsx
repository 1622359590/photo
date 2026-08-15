export default function AdministratorLoginPage() {
  return (
    <main>
      <h1>管理员登录</h1>
      <form action="/api/admin/login" method="post">
        <p>
          <label>
            用户名
            <input name="username" autoComplete="username" required />
          </label>
        </p>
        <p>
          <label>
            密码
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
        </p>
        <button type="submit">登录</button>
      </form>
    </main>
  );
}
