import { cutShape, nameShape } from "@agenteschat/ui/file-name";
import { useState } from "react";
import { StyleSheet, type TextLayoutEvent, View } from "react-native";
import { Text, type TextProps } from "@/ui";
import { cutGuess, nameLetters, nameText } from "./logic";

/** Unseen, and never read by a screen reader: the copy laid out to measure. */
const HIDDEN = {
  pointerEvents: "none",
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

/** How much shorter a cut that still didn't fit is tried again: a tenth of its letters, one at least. */
const STEP = 0.1;

interface Trial {
  /** The name, its lines and the width it was measured for. */
  of: string;
  /** The letters a cut keeps (`cutShape`); null: the whole name. */
  keep: number | null;
  done: boolean;
}

/**
 * A file's name in at most `lines` lines, as the web's card draws it (the kit's `FileName`): whole when it fits, else
 * cut in the middle with its end and extension kept (`cutShape`). Measured off screen at its own width: the whole name
 * first, then a cut sized from the letters its first lines held (`cutGuess`), shorter until it fits, a pass or two.
 * Until then the whole name, cut at its end by the system. A screen reader has the whole name from the card.
 */
export function FileNameText({
  name,
  lines,
  ...props
}: Omit<TextProps, "children" | "numberOfLines"> & { name: string; lines: number }) {
  const [width, setWidth] = useState(0);
  const of = `${lines}:${width}:${name}`;
  const [trial, setTrial] = useState<Trial>({ of, keep: null, done: false });
  // The last name drawn whole or cut, shown while a new width or line count is measured.
  const [shown, setShown] = useState<{ name: string; text: string } | null>(null);
  const now = trial.of === of ? trial : { of, keep: null, done: false };
  const tried = nameText(now.keep === null ? nameShape(name) : cutShape(name, now.keep));
  const text = now.done ? tried : shown?.name === name ? shown.text : nameText(nameShape(name));
  const measured = (e: TextLayoutEvent) => {
    if (now.done || width <= 0) return;
    const held = e.nativeEvent.lines;
    const finish = () => {
      setTrial({ ...now, done: true });
      setShown({ name, text: tried });
    };
    if (held.length <= lines) return finish();
    if (now.keep === null) {
      const fitted = held.slice(0, lines).reduce((sum, line) => sum + nameLetters(line.text), 0);
      return setTrial({ ...now, keep: cutGuess(name, fitted) });
    }
    // The shortest cut is all it can do ("…" and the extension).
    if (now.keep === 0) return finish();
    setTrial({ ...now, keep: Math.max(0, now.keep - Math.max(1, Math.ceil(now.keep * STEP))) });
  };
  return (
    <View>
      <Text
        {...props}
        numberOfLines={lines}
        onLayout={(e) => {
          const next = Math.round(e.nativeEvent.layout.width);
          if (next !== width) setWidth(next);
        }}
      >
        {text}
      </Text>
      {width > 0 && !now.done ? (
        <View style={styles.probe} {...HIDDEN}>
          <Text {...props} onTextLayout={measured}>
            {tried}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  probe: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0 },
});
