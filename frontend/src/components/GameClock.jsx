import { useEffect, useState } from "react";
import { gameTime } from "../lib/gameTime";

export const GameClock = () => {
  const [g, setG] = useState(gameTime);
  useEffect(() => {
    const t = setInterval(() => setG(gameTime()), 15000);
    return () => clearInterval(t);
  }, []);
  const hh = String(g.hour).padStart(2, "0");
  const mm = String(g.minute).padStart(2, "0");
  return (
    <div className="game-clock" title={`Vuosi ${g.year}, ${g.month}. kuu, ${g.day}. päivä`} data-testid="game-clock">
      <span>{g.daylight ? "☀" : "☾"} {hh}:{mm}</span>
      <span>{g.day}/{g.month}</span>
      <span className="dim">v{g.year}</span>
    </div>
  );
};
