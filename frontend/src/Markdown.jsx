import React, { useRef, useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import 'katex/dist/katex.min.css';
function Code({ children, className }) {
  const ref = useRef(); const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(ref.current.innerText); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { setCopied(false); } };
  return <div className="code-wrap"><div className="code-head"><span>{className?.match(/language-([^ ]+)/)?.[1] || 'code'}</span><button onClick={copy}>{copied ? <Check size={13}/> : <Copy size={13}/>} {copied ? 'Copied' : 'Copy code'}</button></div><pre><code ref={ref} className={className}>{children}</code></pre></div>;
}
function Markdown({ text }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex, rehypeHighlight]} components={{
    pre: ({ children }) => { const c = React.Children.toArray(children)[0]; return <Code className={c?.props?.className}>{c?.props?.children || children}</Code>; },
    a: ({ children, ...p }) => <a {...p} target="_blank" rel="noreferrer noopener">{children}<ExternalLink size={11}/></a>,
    table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
  }}>{text}</ReactMarkdown>;
}

export default Markdown;
