import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import BFiveApp from "@/bfive/App";
import bfiveCss from "@/bfive/styles.css?raw";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "똑똑" },
      { name: "description", content: "AI 토키와 먼저 대화해 보는 익명 소개팅" },
      { property: "og:title", content: "똑똑" },
      { property: "og:description", content: "AI 토키와 먼저 대화해 보는 익명 소개팅" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  staticData: { importedDocument: { html: { "lang": "ko" }, body: {  } } },
  component: Index,
});

function Index() {
  return (
    <>
      <style>{bfiveCss}</style>
      <ClientOnly
        fallback={
          <div className="app">
            <main className="screen screen--center">
              <p className="center muted">불러오는 중…</p>
            </main>
          </div>
        }
      >
        <BFiveApp />
      </ClientOnly>
    </>
  );
}
