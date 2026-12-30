import { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  DOCUMENT_KIND_LABELS,
  opensAsOwnCopy,
  ownCopyFile,
  type AllocationType,
  type DocumentDto,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Modal } from '@/components/ui'
import { DocumentViewer, canView } from '@/components/DocumentViewer'

/**
 * Opens a document in the app's viewer (PDF, picture, CSV, spreadsheet or Word file), from its bytes through the API,
 * which logs the open. With `proofOf`, a payroll proof opens as that item's own copy instead, drawn by the API with only
 * that item's highlights, and a shared cost's receipt or payment (its `purpose`) as its own copy with the note of its
 * share first. Every viewer has Download under the file's own name. A type the app cannot show opens from
 * its short-lived link.
 */
export function DocumentLink({
  doc,
  children,
  className = '',
  proofOf,
  purpose = '',
  page,
  said,
}: {
  doc: DocumentDto
  children?: React.ReactNode
  className?: string
  /** The item whose own copy this proof opens as; `own` when the caller already knows it is one (the package's tree). */
  proofOf?: {
    target: 'expense' | 'wex'
    id: string
    allocationType?: AllocationType | null
    own?: boolean
  }
  /** What the proof is on its item (receipt, payment, …): a shared cost's receipt and payment open as its own copy. */
  purpose?: string
  /** The page a PDF opens at in the viewer: where its highlight is. */
  page?: number
  /** The highlight its copy carries, told to a screen reader. */
  said?: string
}) {
  const api = useApi()
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState(false)
  const copy =
    proofOf &&
    (proofOf.own || opensAsOwnCopy(doc.kind, purpose, proofOf.allocationType)) &&
    `/payroll/${proofOf.target}/${proofOf.id}/proof/${doc.id}`
  // A picture's own copy is a PDF, a CSV's a spreadsheet: the viewer shows what the API sends.
  const shown = copy ? ownCopyFile(doc) : doc
  const open = async () => {
    if (canView(doc)) return setViewing(true)
    try {
      const { url } = await api.get<{ url: string }>(`/documents/${doc.id}/url`)
      window.open(url, '_blank', 'noopener')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={open}
        className={`cursor-pointer border-0 bg-transparent p-0 font-semibold text-accent hover:underline ${className}`}
        title={`${DOCUMENT_KIND_LABELS[doc.kind]} · ${doc.fileName}${doc.sensitivity === 'personal' ? ' · personal: every read logged' : ''}`}
      >
        {children ?? doc.fileName}
      </button>
      {error && <span className="ml-1 text-xs text-danger">{error}</span>}
      {viewing &&
        // At the page, not inside the table cell the link sits in.
        createPortal(
          <Modal
            title={`${DOCUMENT_KIND_LABELS[doc.kind].replace(/^./, (c) => c.toUpperCase())}: ${doc.fileName}`}
            onClose={() => setViewing(false)}
            wide
          >
            <DocumentViewer
              file={shown}
              doc={doc}
              src={copy || `/documents/${doc.id}/file`}
              page={page}
              said={said}
            />
          </Modal>,
          document.body
        )}
    </>
  )
}
