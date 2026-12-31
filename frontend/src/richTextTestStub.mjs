import { fileURLToPath } from 'node:url';

/** Stub léger pour les tests esbuild qui ne vérifient pas le moteur Crepe. */
export const richTextTestStubPlugin = {
  name: 'rich-text-test-stub',
  setup(build) {
    build.onResolve({ filter: /^\.\/RichTextEditor$/ }, () => ({
      path: 'RichTextEditor', namespace: 'rich-text-test-stub',
    }));
    build.onLoad({ filter: /.*/, namespace: 'rich-text-test-stub' }, () => ({
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      loader: 'js',
      contents: `
        import React from 'react';
        export default function RichTextEditorStub(props) {
          return React.createElement('textarea', {
            id: props.id,
            'aria-label': props.label,
            'data-rich-text': 'crepe',
            'data-readonly': String(Boolean(props.readOnly)),
            disabled: Boolean(props.readOnly),
            value: props.value,
            maxLength: props.maxLength,
            placeholder: props.placeholder,
            rows: 3,
            onChange: (event) => props.onChange(event.target.value),
          });
        }
      `,
    }));
  },
};
