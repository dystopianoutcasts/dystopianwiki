import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { fetchRoles } from '../../lib/adminApi';
import { loginUrlFor } from '../../utils/loginNext';

// Shows its children to site admins only, with the same checks and words as /admin
// (AdminDashboardPage). Everyone else is told why they see nothing, and how to log in.
// `returnTo` is where the login sends the admin back to.

export function AdminOnly({ returnTo, children }: { returnTo: string; children: ReactNode }) {
  const { user, loading } = useAuth();
  // The answer is kept with the account it is for, so a switch of account never shows the
  // children for one render on the previous account's answer.
  const [answer, setAnswer] = useState<{ userId: string; admin: boolean } | null>(null);
  const userId = user?.id ?? null;
  const admin = answer !== null && answer.userId === userId ? answer.admin : null;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void fetchRoles().then((r) => {
      if (!cancelled) setAnswer({ userId, admin: r.admin });
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (loading || (user && admin === null)) {
    return (
      <p className="records-gate" role="status">
        Checking your account...
      </p>
    );
  }
  if (!user) {
    return (
      <section className="records-gate" aria-labelledby="admin-only-title">
        <h2 id="admin-only-title">This page is for admins for now</h2>
        <p>Log in with an admin account to see it.</p>
        <Link className="home-section__more-link" to={loginUrlFor(returnTo)}>
          Log in
        </Link>
      </section>
    );
  }
  if (!admin) {
    return (
      <section className="records-gate" aria-labelledby="admin-only-title">
        <h2 id="admin-only-title">This page is for admins for now</h2>
        <p>
          You are logged in{user.email ? <> as {user.email}</> : null}, but this account is not an admin.
        </p>
      </section>
    );
  }
  return <>{children}</>;
}
