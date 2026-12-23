import { useState } from "react";

import { Bot } from "@/components/Bot";
import { DitherGround } from "@/components/DitherGround";
import { ProductWindow } from "@/components/ProductWindow";
import { ADA, type Answer, JUNO, OTIS, pipAfter } from "@/lib/crew";

export function Stage() {
  const [answer, setAnswer] = useState<Answer>("waiting");
  const pip = pipAfter(answer);

  return (
    <div className="stage">
      <DitherGround />
      <div className="scene">
        <Bot member={ADA} cells={48} className="ada" />
        <Bot member={OTIS} cells={36} className="otis" />
        <Bot member={JUNO} cells={16} className="juno" />
        <ProductWindow pip={pip} answer={answer} onAnswer={setAnswer} />
        <Bot member={pip} cells={16} className="pip" />
      </div>
    </div>
  );
}
