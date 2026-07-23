import { Spotlight } from "@/components/spotlight";
import { url } from "inspector";

export default function Home() {
  return (
    <main className="min-h-screen flex items-center justify-center p-6" style={{ backgroundImage: "url('/BG.png')" }}>
      <Spotlight />
    </main>
  );
}
