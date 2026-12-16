import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, IconButton } from "../ui/primitives.tsx";
import { CloseIcon, VolumeIcon, VolumeOffIcon } from "./icons.tsx";
import { Pin } from "./Pin.tsx";

const storageKey = "embed-ide:pin-dismissed";
const touredKey = "embed-ide:pin-toured";
type Phase = "board" | "verify" | "finished" | "idle" | "hidden";
/** Pin's visibility: null = never answered, "idle" = shown as the companion, "true" = closed. */
type Stored = "idle" | "true" | null;

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // Pin still works in this session without local storage.
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Browser storage can be disabled.
  }
}

/** Pin offers the tour on the start screen until the user finishes it or closes Pin. */
export function shouldOfferTour(stored: Stored, toured: boolean): boolean {
  return !toured && stored !== "true";
}

/** The tour only starts when the user accepts Pin's offer or replays it. */
export function usePinGuide() {
  const [stored, setStored] = useState<Stored>(() => {
    const value = readStorage(storageKey);
    return value === "idle" || value === "true" ? value : null;
  });
  // Kept apart from visibility so closing and re-showing Pin don't forget a finished tour.
  const [toured, setToured] = useState(() => readStorage(touredKey) === "true");
  const [phase, setPhase] = useState<Phase>(() => (stored === "true" ? "hidden" : "idle"));
  // Answered this page visit: the offer returns on the next visit, not on the next trip to the start screen.
  const [answered, setAnswered] = useState(false);

  function move(next: Phase) {
    setPhase(next);
    if (next === "board" || next === "verify") return;
    const value = next === "hidden" ? "true" : "idle";
    setStored(value);
    writeStorage(storageKey, value);
  }

  useEffect(() => {
    if (phase !== "finished") return;
    const timer = window.setTimeout(() => setPhase("idle"), 5000);
    return () => window.clearTimeout(timer);
  }, [phase]);

  return {
    phase,
    offering: !answered && phase === "idle" && shouldOfferTour(stored, toured),
    /** Hides the offer for this visit without changing Pin. */
    answer: () => setAnswered(true),
    confirm: () => move("verify"),
    skip: () => {
      setAnswered(true);
      move("idle");
    },
    close: () => {
      setAnswered(true);
      move("hidden");
    },
    show: () => move("idle"),
    complete: () => {
      if (phase !== "board" && phase !== "verify") return;
      setToured(true);
      writeStorage(touredKey, "true");
      move("finished");
    },
    replay: () => {
      setAnswered(true);
      move("board");
    },
  };
}

interface GuideProps {
  guide: ReturnType<typeof usePinGuide>;
  tools: "unsupported" | "starting" | "failed" | "ready";
  inspector: "hardware" | "simulator" | "closed";
  building: boolean;
  failed: boolean;
  hasBuild: boolean;
  buildOutputVisible: boolean;
  simulatorLoaded: boolean;
  simulatorError: boolean;
}

type Step = {
  target:
    | "boot"
    | "settings"
    | "compatibility"
    | "inspector"
    | "board"
    | "verify"
    | "run-build"
    | "run"
    | "stage"
    | "simulator"
    | "reload";
  clip: string;
  text: string;
};

export function tourStep({
  phase,
  tools,
  inspector,
  building,
  failed,
  hasBuild,
  buildOutputVisible,
  simulatorLoaded,
  simulatorError,
}: Omit<GuideProps, "guide"> & { phase: Phase }): Step {
  if (tools === "unsupported")
    return {
      target: "compatibility",
      clip: "unsupported",
      text: "I’m Pin. You can edit here. To compile and run a sketch, open the IDE in a browser listed above.",
    };
  if (tools === "failed")
    return {
      target: "settings",
      clip: "startup-error",
      text: "The build tools stopped. Open Settings to restart them.",
    };
  if (tools === "starting")
    return {
      target: "boot",
      clip: "starting",
      text: "Welcome to embed-ide! I’m Pin. Your Linux VM is booting right here in the browser—hang tight!",
    };
  if (failed && !building && phase !== "finished")
    return {
      target:
        inspector === "simulator"
          ? simulatorLoaded
            ? "reload"
            : "run"
          : inspector === "closed"
            ? "inspector"
            : "verify",
      clip: "failed",
      text: "Check the first error in Build Output. Fix it, then try again.",
    };
  if (inspector === "closed")
    return {
      target: "inspector",
      clip: "inspector",
      text: "Follow me! Open the right sidebar to try a virtual Arduino.",
    };
  if (inspector === "simulator") {
    if (simulatorError)
      return {
        target: simulatorLoaded ? "reload" : "run",
        clip: "error",
        text: "The simulator hit an error. Check the message below the board before retrying.",
      };
    if (phase === "finished")
      return {
        target: "stage",
        clip: "running",
        text: "It’s alive! Check Serial Monitor for output. How else can I help you?",
      };
    if (building)
      return {
        target: simulatorLoaded ? "reload" : "run",
        clip: "compiling",
        text: "Compiling the sketch before the simulator starts.",
      };
    return {
      target: simulatorLoaded ? "reload" : "run",
      clip: simulatorLoaded ? "reload" : "run",
      text: simulatorLoaded
        ? "Click Reload build to run the latest build on the virtual board."
        : "Click here to start! One click and the virtual board is alive—no USB cable required.",
    };
  }
  if (building)
    return {
      target: "verify",
      clip: "coffee",
      text: "Compiling! The first build takes a moment—way faster than six clicks, I promise.",
    };
  if (hasBuild && !buildOutputVisible)
    return {
      target: "simulator",
      clip: "simulator",
      text: "Follow me! Your build is ready—open the Simulator tab to run it.",
    };
  if (hasBuild)
    return {
      target: "run-build",
      clip: "compiled",
      text: "It compiles! Follow me—click Run in Simulator to try it on a virtual board.",
    };
  if (phase === "board")
    return {
      target: "board",
      clip: "board",
      text: "Looks like you want to blink an LED! Can I help? Let’s try this board in the simulator—no cables required.",
    };
  return {
    target: "verify",
    clip: "verify",
    text: "You know, with embed-ide’s browser simulator, it’s just two clicks away! Click Verify to start.",
  };
}

export function resolveTourStep(
  props: Omit<GuideProps, "guide"> & { phase: Phase },
  holdingIntro: boolean,
): Step {
  // Keep Pin on the opening boot line while its audio is still playing, even if the VM finishes booting early.
  if (
    holdingIntro &&
    props.tools === "ready" &&
    !props.building &&
    !props.hasBuild &&
    !props.failed
  ) {
    return tourStep({ ...props, tools: "starting" });
  }
  return tourStep(props);
}

// Keep the guide outside scrollable panels. Move only the overlay, never the target.
function useTourPosition(target: Step["target"], pointing: boolean) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const guide = ref.current!;
    // Startup precedes the controls the rest of the tour points to.
    if (target === "boot") {
      guide.hidden = false;
      guide.style.transform = "translate(24px, calc(100dvh - 100% - 44px))";
      return;
    }
    const selector = target === "simulator" ? '[data-tab="simulator"]' : `[data-pin="${target}"]`;
    const control = document.querySelector<HTMLElement>(selector);
    if (!control) {
      guide.hidden = true;
      return;
    }
    guide.hidden = false;

    if (pointing) control.classList.add("pin-target");
    control.scrollIntoView({ block: "nearest", inline: "nearest" });
    const position = () => {
      const box = control.getBoundingClientRect();
      // The fingertip extends past the SVG. Point down at the Build Output action.
      const fromAbove = target === "run-build";
      const fromBelow = target === "compatibility";
      const y = fromBelow
        ? box.bottom + guide.offsetHeight / 2 + 9
        : fromAbove
          ? box.top - 56
          : box.top + box.height / 2 + 8;
      const x = fromBelow
        ? box.left + box.width / 2 + guide.offsetWidth / 2
        : fromAbove
          ? box.left + box.width / 2
          : box.left - 22;
      const top = Math.max(
        6,
        Math.min(window.innerHeight - guide.offsetHeight - 6, y - guide.offsetHeight / 2),
      );
      const left = Math.max(6, x - guide.offsetWidth);
      guide.style.transform = `translate(${left}px, ${top}px)`;
      guide.dataset.direction = fromBelow ? "up" : fromAbove ? "down" : "right";
    };
    const previous = guide.style.transform;
    position();
    if (
      previous &&
      previous !== guide.style.transform &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      guide.animate([{ transform: previous }, { transform: guide.style.transform }], {
        duration: 460,
        easing: "cubic-bezier(.22,.8,.25,1)",
      });
    }
    const observer = new ResizeObserver(position);
    observer.observe(guide);
    observer.observe(control);
    const panel = control.closest("section");
    if (panel) observer.observe(panel);
    const steps = control.closest("[data-pin-steps]");
    if (steps) observer.observe(steps);
    document.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      control.classList.remove("pin-target");
    };
  }, [target, pointing]);
  return ref;
}

const muteKey = "embed-ide:pin-muted";

function usePinVoice(
  clip: string,
  callbacks?: { onPlay?: (clip: string) => void; onDone?: (clip: string) => void },
) {
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem(muteKey) === "true";
    } catch {
      return false;
    }
  });
  const [speaking, setSpeaking] = useState(false);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  useEffect(() => {
    setSpeaking(false);
    if (muted) {
      callbacksRef.current?.onDone?.(clip);
      return;
    }
    const audio = new Audio(`/pin/${clip}.mp3`);
    let active = true;
    audio.onplaying = () => {
      setSpeaking(true);
      callbacksRef.current?.onPlay?.(clip);
    };
    audio.onended = audio.onerror = () => {
      setSpeaking(false);
      callbacksRef.current?.onDone?.(clip);
    };
    audio.onpause = audio.onwaiting = () => setSpeaking(false);

    function retry(event: Event) {
      if (event.target instanceof Element && event.target.closest(".pin-tour button")) return;
      void audio.play().catch(() => {});
      removeListeners();
    }
    function removeListeners() {
      window.removeEventListener("click", retry);
      window.removeEventListener("keydown", retry);
    }
    void audio.play().catch((error) => {
      if (!active || error.name !== "NotAllowedError") return;
      window.addEventListener("click", retry);
      window.addEventListener("keydown", retry);
    });
    return () => {
      active = false;
      removeListeners();
      audio.onplaying = audio.onended = audio.onerror = audio.onpause = audio.onwaiting = null;
      audio.pause();
      callbacksRef.current?.onDone?.(clip);
    };
  }, [clip, muted]);

  function toggle() {
    setMuted(!muted);
    try {
      localStorage.setItem(muteKey, String(!muted));
    } catch {
      // The control still works during this tour.
    }
  }
  return { speaking, muted, toggle };
}

export function PinGuide(props: GuideProps) {
  const { guide } = props;
  const [holdingIntro, setHoldingIntro] = useState(false);
  const { target, text, clip } = resolveTourStep({ ...props, phase: guide.phase }, holdingIntro);
  const voice = usePinVoice(clip, {
    onPlay: (playedClip) => {
      if (playedClip === "starting") setHoldingIntro(true);
    },
    onDone: (doneClip) => {
      if (doneClip === "starting") setHoldingIntro(false);
    },
  });
  const done = guide.phase === "finished";
  const pointing = !props.building && clip !== "starting";
  const ref = useTourPosition(target, pointing);
  return (
    <aside
      ref={ref}
      aria-label="Pin’s simulator tour"
      className="pin-tour pointer-events-none fixed top-0 left-0 z-30 flex items-center gap-3"
    >
      <div className="pointer-events-auto relative w-72 rounded-card bg-fg-bright px-3 py-2 text-ui leading-snug text-chrome shadow-popover">
        <span
          aria-hidden="true"
          className="absolute top-1/2 -right-1 size-2 rotate-45 bg-fg-bright"
        />
        <p role="status">{text}</p>
        <div className="mt-2 flex items-center justify-between gap-1">
          <Button
            aria-label={voice.muted ? "Unmute Pin" : "Mute Pin"}
            onClick={voice.toggle}
            icon={voice.muted ? <VolumeOffIcon /> : <VolumeIcon />}
            variant="ghost"
            className="bg-black/10! px-2 text-xs text-chrome! hover:bg-black/20!"
          >
            {voice.muted ? "Unmute" : "Mute"}
          </Button>
          <Button
            variant="ghost"
            className="px-1 text-xs text-chrome! hover:bg-black/10!"
            onClick={guide.skip}
          >
            {done ? "Finish tour" : "Skip tour"}
          </Button>
          {target === "board" && <Button onClick={guide.confirm}>Use this board</Button>}
        </div>
      </div>
      <div className="w-26">
        <Pin pointing={pointing} speaking={voice.speaking} />
      </div>
    </aside>
  );
}

export function PinCompanion({ onClose }: { onClose: () => void }) {
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  return (
    <aside
      aria-label="Pin"
      style={
        position && {
          left: `min(${position.left}px, 100vw - 5.5rem)`,
          top: `min(${position.top}px, 100vh - 5rem)`,
        }
      }
      className="group fixed bottom-9 left-4 z-30 h-fit w-22 select-none"
    >
      <div
        className="touch-none cursor-grab active:cursor-grabbing"
        title="Drag Pin to move"
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          const box = event.currentTarget.getBoundingClientRect();
          drag.current = { x: event.clientX - box.left, y: event.clientY - box.top };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
          setPosition({
            left: Math.max(
              0,
              Math.min(
                window.innerWidth - event.currentTarget.offsetWidth,
                event.clientX - drag.current.x,
              ),
            ),
            top: Math.max(
              0,
              Math.min(
                window.innerHeight - event.currentTarget.offsetHeight,
                event.clientY - drag.current.y,
              ),
            ),
          });
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <Pin pointing={false} />
      </div>
      <IconButton
        label="Close Pin"
        className="absolute top-0 right-0 bg-raised opacity-0 shadow-popover group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        onClick={onClose}
      >
        <CloseIcon size={14} />
      </IconButton>
    </aside>
  );
}

/**
 * Pin's greeting on the start screen: plays the welcome clip and asks whether to
 * take the tour. "Show me around" starts it; "No thanks" keeps Pin as a companion.
 */
export function PinOffer({
  onAccept,
  onDecline,
  onClose,
}: {
  onAccept: () => void;
  onDecline: () => void;
  onClose: () => void;
}) {
  const voice = usePinVoice("starting");
  const action = "px-2 text-xs text-chrome! hover:bg-black/10!";
  return (
    <aside aria-label="Pin" className="pin-tour fixed bottom-9 left-4 z-30 flex items-center gap-3">
      <div className="relative w-72 rounded-card bg-fg-bright px-3 py-2 text-ui leading-snug text-chrome shadow-popover">
        <span
          aria-hidden="true"
          className="absolute top-1/2 -right-1 size-2 rotate-45 bg-fg-bright"
        />
        <p role="status">
          Welcome to embed-ide! I’m Pin. Your Linux VM is booting right here in the browser. Want a
          quick tour?
        </p>
        <div className="mt-2 flex items-center gap-1">
          <Button onClick={onAccept}>Show me around</Button>
          <Button variant="ghost" className={action} onClick={onDecline}>
            No thanks
          </Button>
        </div>
        <div className="mt-1 flex items-center justify-between gap-1">
          <Button
            aria-label={voice.muted ? "Unmute Pin" : "Mute Pin"}
            onClick={voice.toggle}
            icon={voice.muted ? <VolumeOffIcon /> : <VolumeIcon />}
            variant="ghost"
            className="bg-black/10! px-2 text-xs text-chrome! hover:bg-black/20!"
          >
            {voice.muted ? "Unmute" : "Mute"}
          </Button>
          <Button variant="ghost" className={action} onClick={onClose}>
            Close Pin
          </Button>
        </div>
      </div>
      <div className="w-26">
        <Pin pointing={false} speaking={voice.speaking} />
      </div>
    </aside>
  );
}
