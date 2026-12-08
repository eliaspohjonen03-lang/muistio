// Stand-in for @excalidraw/mermaid-to-excalidraw in the demo build.
export async function parseMermaidToExcalidraw(): Promise<never> {
  throw new Error('Mermaid is not included in the demo')
}
