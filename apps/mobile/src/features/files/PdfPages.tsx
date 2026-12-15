import type { ArtifactDetail } from "@agenteschat/client";
import { useQuery } from "@tanstack/react-query";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, StyleSheet, View } from "react-native";
import { PdfUtil, PdfView } from "react-native-pdf-light";
import { type SharedValue, useSharedValue } from "react-native-reanimated";
import { IconButton, PressScale, SCREEN_X, Text, TOUCH, useReducedMotion } from "@/ui";
import { useContentWidth } from "@/ui/pane";
import { useMediaPins, useOpenFileTalk, useRevealHere } from "../live-files/talk/hooks";
import { commentSelection, draftPin, type MediaPin, pagePins, pinUnder, pointMark } from "../live-files/talk/logic";
import { PicturePins } from "../live-files/talk/PicturePins";
import { useTalkAbout } from "../live-files/talk/store";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useMeId, useOrgId } from "../shared/hooks";
import { pdfCopyKey } from "./logic";
import { PageBones } from "./PageBones";
import { PDF_GAP, type PdfSheet, pageOffset, pdfLayout, readablePages, readingPage } from "./pdf";
import { usePdfCopy } from "./pdf-preview";

/**
 * A PDF on its screen (ADR 0208): its pages one under the other on the grouped gray, each a white page as wide as the
 * screen less its sides, drawn by the system's own PDF renderer (CGPDFDocument on iOS, PdfRenderer on Android, through
 * `react-native-pdf-light`) from a copy in the cache, read once per version. Each page's open comments are pinned on
 * it (a tap on one opens its message). A touch held on a page marks that page and that point: the conversation is
 * pushed over the PDF about it ("About page 3 of the PDF" over the composer), the person's pin left on the spot while
 * the comment is unsent. A message's line about a page scrolls to it. No pinch zoom: the pins stand on the page as
 * laid out, and a zoom of the system's would draw over them.
 */
export function PdfPages({ detail }: { detail: ArtifactDetail }) {
  const { t } = useTranslation();
  const c = useColors();
  const width = useContentWidth();
  const reduced = useReducedMotion();
  // The copy its cards' first page was drawn from, when one was (`usePdfCopy`): one download for both.
  const copy = usePdfCopy(detail);
  const orgId = useOrgId();
  const path = copy.data?.path;
  // Only opening the document reads every page. On Android this holds the native PDF lock until it finishes.
  const pages = useQuery({
    queryKey: [...pdfCopyKey(orgId, detail.id, detail.shownVersion), "sizes"],
    queryFn: async () => {
      if (!path) throw new Error("no PDF");
      const sizes = await PdfUtil.getPageSizes(path);
      if (!readablePages(sizes)) throw new Error("invalid PDF pages");
      return sizes;
    },
    enabled: !!path,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const retry = async () => {
    // The system may have removed the cached file since a card first showed it.
    const fresh = await copy.refetch();
    if (fresh.isSuccess && pages.isError) await pages.refetch();
  };
  const pageWidth = Math.max(1, width - SCREEN_X * 2);
  const sheets = useMemo(() => pdfLayout(pages.data ?? [], pageWidth), [pages.data, pageWidth]);
  const count = sheets.length;

  // ── Its conversation (ADR 0208) ──
  const pins = useMediaPins(detail);
  const openTalk = useOpenFileTalk(detail);
  const meId = useMeId();
  // The comment being written about a point of it: its pin stays there while the comment is unsent.
  const about = useTalkAbout(detail.conversation?.channelId ?? "");
  const draft = useMemo(
    () => draftPin(about, detail.id, meId ? { type: "user", id: meId } : null),
    [about, detail.id, meId],
  );
  const zoom = useSharedValue(1);
  const onPin = useCallback((messageId: string) => openTalk({ messageId, selection: null }), [openTalk]);
  const onMark = useCallback(
    (page: number, mark: NonNullable<ReturnType<typeof pointMark>>) => {
      openTalk({ selection: commentSelection(pins, { mark, page }, detail.shownVersion) });
    },
    [openTalk, pins, detail.shownVersion],
  );
  // A page button and a link from the conversation both go straight to the requested page. If several short
  // pages fit at the end, keep the one the reader chose until they scroll by hand.
  const list = useRef<FlatList<PdfSheet>>(null);
  const [index, setIndex] = useState(0);
  const [viewport, setViewport] = useState(0);
  const landing = useRef<{ index: number; offset: number } | null>(null);
  const turn = (to: number, markY?: number) => {
    const sheet = sheets[to];
    const last = sheets.at(-1);
    if (!sheet || !last) return;
    const end = Math.max(0, last.offset + last.length - viewport);
    const offset = Math.min(end, pageOffset(sheet, viewport, markY));
    landing.current = { index: to, offset };
    setIndex(to);
    list.current?.scrollToOffset({ offset, animated: !reduced });
  };
  useRevealHere(detail.id, count > 0 && viewport > 0 && !!path, (selection) => {
    if (selection.page) turn(selection.page - 1, selection.mark?.y);
  });
  const label = (at: number) => t("mobile.files.talk.pdfPage", { page: at + 1, count });

  if (copy.isError || pages.isError)
    return (
      <View style={[styles.middle, { backgroundColor: c.grouped }]}>
        <LoadFailed title={t("mobile.files.talk.pdfFailed")} onRetry={() => void retry()} />
      </View>
    );
  if (!copy.data) return <PageBones />;
  if (!pages.data || !path) return <PageBones />;
  return (
    <View style={styles.fill}>
      <FlatList
        ref={list}
        key={pageWidth}
        data={sheets}
        initialScrollIndex={index}
        onLayout={(e) => setViewport(e.nativeEvent.layout.height)}
        onScrollBeginDrag={() => {
          landing.current = null;
        }}
        scrollEventThrottle={64}
        onScroll={({ nativeEvent }) => {
          const y = nativeEvent.contentOffset.y;
          const target = landing.current;
          setIndex(
            target && Math.abs(y - target.offset) < 1
              ? target.index
              : readingPage(sheets, y, nativeEvent.layoutMeasurement.height),
          );
        }}
        keyExtractor={(_, i) => String(i)}
        style={[styles.fill, { backgroundColor: c.grouped }]}
        // The line under the screen keeps the bottom's room.
        contentContainerStyle={styles.pages}
        getItemLayout={(_, i) => sheets[i]}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={5}
        showsVerticalScrollIndicator
        renderItem={({ item, index }) => (
          <PdfPage
            path={path}
            page={index + 1}
            count={count}
            width={pageWidth}
            height={item.height}
            pins={pins}
            draft={draft?.selection.page === index + 1 ? draft : null}
            zoom={zoom}
            onRetry={copy.refetch}
            onPin={onPin}
            onMark={onMark}
          />
        )}
      />
      {count > 1 ? (
        <View style={[styles.nav, { backgroundColor: c.bg }]}>
          <IconButton
            small
            icon="up"
            label={label(Math.max(0, index - 1))}
            disabled={index === 0}
            onPress={() => turn(index - 1)}
          />
          <Text variant="footnote" tone="ink2" style={styles.place}>
            {label(index)}
          </Text>
          <IconButton
            small
            icon="down"
            label={label(Math.min(count - 1, index + 1))}
            disabled={index === count - 1}
            onPress={() => turn(index + 1)}
          />
        </View>
      ) : null}
    </View>
  );
}

/** One page: white, its comments' pins over it, a tap reading a pin, a held touch marking a point there. */
const PdfPage = memo(function PdfPage({
  path,
  page,
  count,
  width,
  height,
  pins,
  draft,
  zoom,
  onRetry,
  onPin,
  onMark,
}: {
  path: string;
  /** From 1. */
  page: number;
  count: number;
  width: number;
  height: number;
  pins: readonly MediaPin[];
  draft: MediaPin | null;
  zoom: SharedValue<number>;
  onRetry: () => Promise<unknown>;
  onPin: (messageId: string) => void;
  onMark: (page: number, mark: NonNullable<ReturnType<typeof pointMark>>) => void;
}) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const here = useMemo(() => pagePins(pins, page), [pins, page]);
  const spot = (x: number, y: number) => ({ x: x / width, y: y / height, width, height });
  const tap = (x: number, y: number) => {
    const pin = pinUnder(here, spot(x, y));
    if (pin) onPin(pin.messageId);
  };
  const hold = (x: number, y: number) => {
    const mark = pointMark(spot(x, y));
    if (mark) onMark(page, mark);
  };
  if (failed)
    return (
      <View style={[styles.failed, { width, height }]}>
        <LoadFailed
          title={t("mobile.files.talk.pdfFailed")}
          onRetry={() => void onRetry().then(() => setFailed(false))}
        />
      </View>
    );
  return (
    <PressScale
      to={1}
      haptic={false}
      onPress={(e) => tap(e.nativeEvent.locationX, e.nativeEvent.locationY)}
      onLongPress={(e) => hold(e.nativeEvent.locationX, e.nativeEvent.locationY)}
      // The system's own press and hold; a finger that scrolls the pages instead cancels it.
      delayLongPress={450}
      accessibilityLabel={t("mobile.files.talk.pdfPage", { page, count })}
      accessibilityHint={t("mobile.files.talk.hint.pdf")}
      style={[styles.page, { width, height }]}
    >
      <PdfView
        source={path}
        page={page - 1}
        resizeMode="contain"
        style={{ width, height }}
        onError={() => setFailed(true)}
      />
      {here.length > 0 || draft ? <PicturePins pins={here} zoom={zoom} draft={draft} /> : null}
    </PressScale>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pages: { paddingTop: PDF_GAP },
  nav: {
    minHeight: TOUCH,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    paddingHorizontal: SCREEN_X,
  },
  place: { flexShrink: 1, textAlign: "center", fontVariant: ["tabular-nums"] },
  middle: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: SCREEN_X },
  // A page as paper reads: white whatever the theme, on the gray between pages.
  page: { alignSelf: "center", marginBottom: PDF_GAP, backgroundColor: "#fff" },
  failed: { alignSelf: "center", marginBottom: PDF_GAP, alignItems: "center", justifyContent: "center" },
});
