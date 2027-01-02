import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { setSessionToken } from "../../../lib/api-client-react/src/http";
import App from "./pages/finance-pages";
import "@fontsource-variable/manrope";
import "./index.css";
function Workspace({
  account,
  viewer = false,
}: {
  account?: ReactNode;
  viewer?: boolean;
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: 1, staleTime: 15000, gcTime: 60000 },
          mutations: { retry: false, gcTime: 0 },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <App profile={account} viewer={viewer} />
    </QueryClientProvider>
  );
}
const root = createRoot(document.getElementById("root")!);
if (import.meta.env.MODE === "sandbox") root.render(<Workspace />);
else if (import.meta.env.VITE_AUTH_MODE === "local") {
  import("./local").then(({ LocalSignIn }) =>
    root.render(
      <LocalSignIn
        render={(role, button) => (
          <Workspace account={button} viewer={role === "viewer"} />
        )}
      />,
    ),
  );
} else {
  const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
  if (!key)
    root.render(<main>Set VITE_CLERK_PUBLISHABLE_KEY to enable sign-in.</main>);
  else
    import("@clerk/react").then(
      ({ ClerkProvider, useAuth, SignIn, UserButton }) => {
        function Auth() {
          const { isLoaded, isSignedIn, getToken, userId, sessionId } =
            useAuth();
          if (!isLoaded) return <main>Loading sign-in…</main>;
          if (!isSignedIn)
            return (
              <section className="login">
                <SignIn routing="hash" fallbackRedirectUrl="/accounts" />
              </section>
            );
          setSessionToken(getToken);
          return (
            <Workspace key={userId + sessionId} account={<UserButton />} />
          );
        }
        root.render(
          <ClerkProvider publishableKey={key}>
            <Auth />
          </ClerkProvider>,
        );
      },
    );
}
