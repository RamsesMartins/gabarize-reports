import { autocompletion, completionKeymap, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { linter, type Diagnostic } from '@codemirror/lint';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { expressionError, type Suggestion } from './model';

interface Props {
  value: string;
  onChange(v: string): void;
  /** `template`: texto com `{{ expressão }}`; `expression`: a expressão inteira. */
  mode: 'template' | 'expression';
  suggestions: Suggestion[];
  placeholder?: string;
  minHeight?: number;
  ariaLabel?: string;
}

/** Editor com autocompletar (F., P., V., funções) e sublinhado de erro de sintaxe. Empacotado localmente (sem CDN). */
export function ExpressionEditor({ value, onChange, mode, suggestions, placeholder, minHeight = 56, ariaLabel }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const live = useRef({ onChange, mode, suggestions });
  live.current = { onChange, mode, suggestions };

  useEffect(() => {
    const complete = (ctx: CompletionContext) => {
      const { mode: m, suggestions: list } = live.current;
      if (m === 'template') {
        const before = ctx.state.sliceDoc(0, ctx.pos);
        if (before.lastIndexOf('{{') < 0 || before.lastIndexOf('}}') > before.lastIndexOf('{{')) return null; // fora de {{ }}
      }
      const word = ctx.matchBefore(/[A-Za-z_][A-Za-z0-9_.]*/);
      if (!word && !ctx.explicit) return null;
      return {
        from: word ? word.from : ctx.pos,
        validFor: /^[A-Za-z_][A-Za-z0-9_.]*$/,
        options: list.map((s) => ({
          label: s.label,
          detail: s.detail,
          type: s.kind === 'function' ? 'function' : s.kind === 'field' ? 'property' : 'variable',
          apply: s.insert ?? s.label,
          boost: s.kind === 'field' ? 2 : s.kind === 'param' ? 1 : 0,
        })),
      };
    };

    const lint = linter((v): Diagnostic[] => {
      const len = v.state.doc.length;
      return expressionError(v.state.doc.toString(), live.current.mode === 'template').map((e) => ({
        from: Math.min(e.from, len), to: Math.min(Math.max(e.to, e.from + 1), len), severity: 'error', message: e.message,
      }));
    }, { delay: 250 });

    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap]),
          autocompletion({ override: [complete], icons: false }),
          lint,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel ?? 'Expressão', spellcheck: 'false' }),
          placeholder ? cmPlaceholder(placeholder) : [],
          // digitar "{{" já insere o par de fechamento
          EditorView.inputHandler.of((ev, from, to, text) => {
            if (live.current.mode === 'template' && text === '{' && ev.state.sliceDoc(from - 1, from) === '{') {
              ev.dispatch({ changes: { from, to, insert: '{  }}' }, selection: { anchor: from + 2 } });
              return true;
            }
            return false;
          }),
          EditorView.updateListener.of((u) => { if (u.docChanged) live.current.onChange(u.state.doc.toString()); }),
        ],
      }),
    });
    view.current = v;
    return () => { v.destroy(); view.current = null; };
    // o editor é criado uma vez; props mutáveis passam por `live`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // mudanças vindas de fora (desfazer global, trocar de elemento)
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  return <div className="expr" ref={host} style={{ minHeight }} />;
}
