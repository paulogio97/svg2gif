import React from 'react';
import Converter from './Converter';

function App() {
  return (
    <>
      <h1>SVG to GIF</h1>
      <p className="subtitle">High quality, animated SVG conversion made easy.</p>

      <main className="glass-panel">
        <Converter />
      </main>
    </>
  )
}

export default App
