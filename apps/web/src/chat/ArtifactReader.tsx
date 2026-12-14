/** 逐页显示已经由宿主核验的字节，工件实例不共享读取状态。 */
import type { ArtifactRef } from "@omp-bot/contracts";
import { FileText } from "lucide-react";
import { useState } from "react";
import type { VerifiedPage } from "./artifact-pages.js";
import { ArtifactPager } from "./artifact-pages.js";

interface ArtifactProps {
  /** 只读查询的会话范围。 */
  readonly sessionId: string;
  /** 完整工件引用，通道、长度和摘要一起校验。 */
  readonly artifact: ArtifactRef;
  /** 界面中可辨识的工件用途。 */
  readonly label: string;
  /** 同一段预览若已在外部正文显示，不重复展示。 */
  readonly showPreview?: boolean;
}

const bytes = new Intl.NumberFormat("zh-CN");

function ArtifactPages({ artifact, sessionId, label, showPreview = true }: ArtifactProps) {
  const [pager] = useState(
    () =>
      new ArtifactPager(artifact, (offset) =>
        window.ompDesktop.request({
          type: "artifact",
          sessionId,
          ref: artifact,
          offset,
        }),
      ),
  );
  const [page, setPage] = useState<VerifiedPage>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load(restart = false): Promise<void> {
    setLoading(true);
    setFailed(false);
    try {
      setPage(await pager.read(restart));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="omp-artifact" aria-label={label}>
      <header>
        <span>
          <FileText size={13} aria-hidden="true" /> {label}
        </span>
        <span>{bytes.format(artifact.byteLength)} 字节</span>
      </header>
      <p className="omp-artifact__hash" title={artifact.sha256}>
        SHA-256 · {artifact.sha256}
      </p>
      {!page && showPreview && artifact.previewText && (
        <pre>
          {artifact.previewText}
          {artifact.truncated && "…"}
        </pre>
      )}
      {failed && (
        <p className="omp-chat-error" role="alert">
          工件读取或校验失败，未显示无效内容。
        </p>
      )}
      <div aria-live="polite" aria-busy={loading}>
        {page && (
          <>
            <p className="omp-artifact__verified">
              已校验 · 第 {bytes.format(page.from + 1)}–{bytes.format(page.through)} 字节
            </p>
            {page.text ? <pre>{page.text}</pre> : <p>本页没有完整字符，可继续读取。</p>}
          </>
        )}
      </div>
      <div className="omp-artifact__actions">
        {page?.next !== null && (
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void load();
            }}
          >
            {loading ? "正在校验…" : page ? "下一页" : "校验并分页读取"}
          </button>
        )}
        {page && (page.from > 0 || page.next !== null) && (
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void load(true);
            }}
          >
            从头读取
          </button>
        )}
      </div>
    </section>
  );
}

/** 更换会话、通道或引用时不沿用上一份工件的页码和校验结果。 */
export function ArtifactReader(props: ArtifactProps) {
  const { sessionId, artifact } = props;
  return (
    <ArtifactPages
      key={`${sessionId}:${artifact.channel}:${artifact.artifactId}:${artifact.sha256}:${artifact.byteLength}`}
      {...props}
    />
  );
}
