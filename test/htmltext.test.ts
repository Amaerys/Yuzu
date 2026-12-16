import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlText } from "../src/lib/htmltext";
import { spokenText } from "../src/lib/voice";

test("2.0.6: card HTML as text: no pictures, drawings, styles or hidden parts; blocks get a space, formatting doesn't", () => {
  const h = `<div data-yuzu-nosay>Lesesaal · Franz Kafka</div><img alt="Crest of Prague: bridge towers"><svg><title>x</title></svg><h2>Betrachtung</h2><p>Entlarvung eines <b>Bauern</b>fängers</p><span hidden data-yuzu-set="a=1">secret</span><style>p{color:red}</style>`;
  assert.equal(htmlText(h), "Lesesaal · Franz Kafka Betrachtung Entlarvung eines Bauernfängers");
  assert.equal(htmlText(h, { skipLabels: true }), "Betrachtung Entlarvung eines Bauernfängers");
  assert.equal(htmlText(`<span style='display:flex'><span>↻ Das Wortkarussell</span><span>Kapitel 01</span></span><span style='display:block'>Someone is breathing.</span>`), "↻ Das Wortkarussell Kapitel 01 Someone is breathing.");
  assert.equal(htmlText("K &gt; 5.5 &amp; &#228;"), "K > 5.5 & ä");
  assert.equal(spokenText("<p>Eins</p><p>Zwei.</p><div data-yuzu-nosay>Label</div>"), "Eins. Zwei");
});
