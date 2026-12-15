import { useEffect, useRef, useState } from "react";
import { clampTargetCount } from "./fleetBuilderHelpers";

export interface RosterCountInputProps {
  count: number;
  maxAffordable: number;
  themeText: string;
  redTeam?: boolean;
  hullName: string;
  groupId: number;
  onChangeCount: (newCount: number) => void;
}

export function RosterCountInput({
  count,
  maxAffordable,
  themeText,
  redTeam = false,
  hullName,
  groupId,
  onChangeCount,
}: RosterCountInputProps) {
  const [localValue, setLocalValue] = useState(String(count));
  const isCanceledRef = useRef(false);
  const initialCountRef = useRef(count);

  useEffect(() => {
    setLocalValue(String(count));
  }, [count]);

  const commit = (valueStr: string) => {
    const digitsOnly = valueStr.replace(/[^\d]/g, "");
    const parsed = digitsOnly === "" ? 0 : parseInt(digitsOnly, 10);
    const parsedValue = Number.isNaN(parsed) ? 0 : parsed;
    const targetCount = clampTargetCount(parsedValue, maxAffordable);
    setLocalValue(String(targetCount));
    if (targetCount !== count) {
      onChangeCount(targetCount);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw === "") {
      setLocalValue("");
      return;
    }
    const digitsOnly = raw.replace(/[^\d]/g, "");
    if (digitsOnly === "") {
      setLocalValue("");
      return;
    }
    const parsed = parseInt(digitsOnly, 10);
    if (Number.isNaN(parsed)) {
      return;
    }
    const clamped = clampTargetCount(parsed, maxAffordable);
    setLocalValue(String(clamped));
    if (clamped > 0 && clamped !== count) {
      onChangeCount(clamped);
    }
  };

  const handleBlur = () => {
    if (isCanceledRef.current) {
      isCanceledRef.current = false;
      return;
    }
    commit(localValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.currentTarget.blur();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      isCanceledRef.current = true;
      setLocalValue(String(initialCountRef.current));
      if (count !== initialCountRef.current) {
        onChangeCount(initialCountRef.current);
      }
      e.currentTarget.blur();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (count < maxAffordable) {
        onChangeCount(count + 1);
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (count > 0) {
        onChangeCount(count - 1);
      }
    } else if (
      e.key.length === 1 &&
      !/^[0-9]$/.test(e.key) &&
      !((e.ctrlKey || e.metaKey) && !e.altKey)
    ) {
      e.preventDefault();
    }
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      value={localValue}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      onFocus={(e) => {
        isCanceledRef.current = false;
        initialCountRef.current = count;
        e.target.select();
      }}
      title="Click or type to edit quantity"
      aria-label={`Quantity of ${hullName} in Group ${groupId}`}
      className={`font-mono text-xs font-bold w-9 min-w-[24px] text-center bg-transparent border-0 outline-none focus:bg-zinc-900 focus:ring-1 rounded px-0.5 py-0 m-0 ${redTeam ? "focus:ring-red-500/50" : "focus:ring-cyan-500/50"} ${themeText}`}
    />
  );
}
