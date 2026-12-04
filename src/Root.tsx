import React from "react";
import { Composition } from "remotion";
import { Film, calculateMetadata } from "./Film";
import { projects } from "./projects";

export const Root: React.FC = () => (
  <>
    {projects.map((p) => (
      <Composition key={p.id} id={p.id} component={Film} defaultProps={p.props} calculateMetadata={calculateMetadata}
        durationInFrames={24} fps={24} width={1920} height={1080} />
    ))}
  </>
);
