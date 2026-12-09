import type * as Monaco from "monaco-editor";

interface ArduinoSymbol {
  name: string;
  parameters?: readonly string[];
  description: string;
}

const core: readonly ArduinoSymbol[] = [
  {
    name: "pinMode",
    parameters: ["pin", "mode"],
    description: "Configure a pin as INPUT, OUTPUT, or INPUT_PULLUP.",
  },
  {
    name: "digitalWrite",
    parameters: ["pin", "value"],
    description: "Write HIGH or LOW to a digital pin.",
  },
  {
    name: "digitalRead",
    parameters: ["pin"],
    description: "Read the digital pin state as HIGH or LOW.",
  },
  {
    name: "analogRead",
    parameters: ["pin"],
    description: "Read a value from an analog input pin.",
  },
  {
    name: "analogWrite",
    parameters: ["pin", "value"],
    description: "Write a PWM duty cycle or a DAC value on a supported pin.",
  },
  {
    name: "delay",
    parameters: ["ms"],
    description: "Pause the sketch for the given number of milliseconds.",
  },
  {
    name: "delayMicroseconds",
    parameters: ["us"],
    description: "Pause the sketch for the given number of microseconds.",
  },
  {
    name: "millis",
    parameters: [],
    description: "Return the milliseconds elapsed since the sketch started.",
  },
  {
    name: "micros",
    parameters: [],
    description: "Return the microseconds elapsed since the sketch started.",
  },
  { name: "LED_BUILTIN", description: "Pin number of the board's built-in LED, when available." },
  { name: "HIGH", description: "Logic high for digital input or output." },
  { name: "LOW", description: "Logic low for digital input or output." },
  { name: "INPUT", description: "Configure a pin as an input." },
  {
    name: "INPUT_PULLUP",
    description: "Configure a pin as an input with its internal pull-up enabled.",
  },
  { name: "OUTPUT", description: "Configure a pin as an output." },
  {
    name: "Serial",
    description: "The board's primary serial port. Use Serial.begin() to initialize it.",
  },
];

const serial: readonly ArduinoSymbol[] = [
  {
    name: "begin",
    parameters: ["baud"],
    description: "Initialize the serial port at the given baud rate.",
  },
  { name: "available", parameters: [], description: "Return the number of bytes ready to read." },
  {
    name: "read",
    parameters: [],
    description: "Read the next byte, or return -1 if none is available.",
  },
  { name: "write", parameters: ["value"], description: "Send data as bytes over the serial port." },
  {
    name: "print",
    parameters: ["value"],
    description: "Send a value as text over the serial port.",
  },
  {
    name: "println",
    parameters: ["value"],
    description: "Send a value as text followed by a line ending.",
  },
];

function getSymbols(model: Monaco.editor.ITextModel, lineNumber: number, startColumn: number) {
  const beforeWord = model
    .getLineContent(lineNumber)
    .slice(0, startColumn - 1)
    .trimEnd();
  if (/(?:^|[^\w.>:])Serial\s*\.$/.test(beforeWord)) return { symbols: serial, prefix: "Serial." };
  if (/(?:\.|->|::)$/.test(beforeWord)) return;
  return { symbols: core, prefix: "" };
}

function signature(symbol: ArduinoSymbol, prefix: string): string {
  const args = symbol.parameters ? `(${symbol.parameters.join(", ")})` : "";
  return `${prefix}${symbol.name}${args}`;
}

export function getArduinoCompletions(
  languages: typeof Monaco.languages,
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
): Monaco.languages.CompletionList | undefined {
  const { lineNumber, column } = position;
  const word = model.getWordUntilPosition(position);
  const context = getSymbols(model, lineNumber, word.startColumn);
  if (!context) return;

  const endColumn = model.getWordAtPosition(position)?.endColumn ?? column;
  const range = {
    startLineNumber: lineNumber,
    endLineNumber: lineNumber,
    startColumn: word.startColumn,
    endColumn,
  };
  const hasArguments = model
    .getLineContent(lineNumber)
    .slice(endColumn - 1)
    .trimStart()
    .startsWith("(");

  return {
    suggestions: context.symbols.map((symbol) => {
      const placeholders = symbol.parameters?.map(
        (parameter, index) => `\${${index + 1}:${parameter}}`,
      );
      const args = placeholders && !hasArguments ? `(${placeholders.join(", ")})$0` : "";
      return {
        label: symbol.name,
        kind: symbol.parameters
          ? languages.CompletionItemKind.Function
          : languages.CompletionItemKind.Constant,
        detail: signature(symbol, context.prefix),
        documentation: symbol.description,
        insertText: `${symbol.name}${args}`,
        insertTextRules: languages.CompletionItemInsertTextRule.InsertAsSnippet,
        range,
      };
    }),
  };
}

export function getArduinoHover(
  model: Monaco.editor.ITextModel,
  position: Monaco.Position,
): Monaco.languages.Hover | undefined {
  const word = model.getWordAtPosition(position);
  if (!word) return;
  const context = getSymbols(model, position.lineNumber, word.startColumn);
  const symbol = context?.symbols.find(({ name }) => name === word.word);
  if (!context || !symbol) return;

  return {
    range: {
      startLineNumber: position.lineNumber,
      endLineNumber: position.lineNumber,
      startColumn: word.startColumn,
      endColumn: word.endColumn,
    },
    contents: [
      { value: `\`\`\`cpp\n${signature(symbol, context.prefix)}\n\`\`\`` },
      { value: symbol.description },
    ],
  };
}
