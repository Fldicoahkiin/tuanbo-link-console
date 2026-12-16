import { InspectorPanel } from './EditorInspector';

export function EditorPictureRow({ pixelOpen, lowPower, stage, inspector, splitter, inspectorRef, pixelEditor }: {
  pixelOpen: boolean; lowPower: boolean; stage: React.ReactNode; inspector: React.ReactNode; splitter: React.ReactNode;
  inspectorRef: (node: HTMLDivElement | null) => void; pixelEditor: React.ReactNode;
}): JSX.Element {
  return <div className="editor-preview-row" data-pixels={pixelOpen} data-vj={false}>
    <div className="editor-picture-area" data-pixels={pixelOpen} data-picture={!lowPower}>
      <div className="pixel-stage-grid">
        {!lowPower && stage}
        {pixelEditor}
      </div>
    </div>
    {!lowPower && splitter}
    {pixelOpen ? <InspectorPanel title="灯箱属性" backLabel="" onBack={undefined}><div className="pixel-inspector-host" ref={inspectorRef} /></InspectorPanel> : inspector}
  </div>;
}
