import { useEffect, useState } from "react";
import { TranslationProvider } from "./hooks/useTranslation";
import Layout from "./components/Layout";
import HomePage from "./components/HomePage";
import TicTacToePage from "./pages/TicTacToePage";
import DartCounterPage from "./pages/DartCounterPage";
import DartHistoryPage from "./pages/DartHistoryPage";
import AutoScorePage from "./pages/AutoScorePage";
import AutoScoreSpeedPage from "./pages/AutoScoreSpeedPage";
import AutoScoreCapturePage from "./pages/AutoScoreCapturePage";

type Page = "home" | "tictactoe" | "dartcounter" | "darthistory" | "autoscore" | "autoscorespeed" | "autoscorecapture";

function parseHash(hash: string): Page {
  if (hash === "#/tictactoe") return "tictactoe";
  if (hash === "#/dartcounter") return "dartcounter";
  if (hash === "#/dartcounter/history") return "darthistory";
  if (hash === "#/autoscore") return "autoscore";
  if (hash === "#/autoscore/speed") return "autoscorespeed";
  if (hash === "#/autoscore/capture") return "autoscorecapture";
  return "home";
}

export default function App() {
  const [currentPage, setCurrentPage] = useState<Page>(() =>
    parseHash(window.location.hash),
  );

  useEffect(() => {
    function onHashChange() {
      setCurrentPage(parseHash(window.location.hash));
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  return (
    <TranslationProvider>
      <Layout>
        {currentPage === "home" && <HomePage />}
        {currentPage === "tictactoe" && <TicTacToePage />}
        {currentPage === "dartcounter" && <DartCounterPage />}
        {currentPage === "darthistory" && <DartHistoryPage />}
        {currentPage === "autoscore" && <AutoScorePage />}
        {currentPage === "autoscorespeed" && <AutoScoreSpeedPage />}
        {currentPage === "autoscorecapture" && <AutoScoreCapturePage />}
      </Layout>
    </TranslationProvider>
  );
}
