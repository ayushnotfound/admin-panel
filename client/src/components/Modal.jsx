import { useEffect, useId, useRef } from 'react'
import './Modal.css'

// A pop-up window, reused by every form that opens on top of a page.
// Built on the browser's own <dialog> element, which gives us the dark backdrop,
// closing with the Esc key, and keeping keyboard focus inside the pop-up — for free.
//
//   {isOpen && <Modal title="Edit user" onClose={close}>...content...</Modal>}
//
// It opens as soon as it appears, so show/hide it by rendering it or not.
// wide = more room, for pop-ups with a table inside (e.g. an order's items).
function Modal({ title, onClose, wide = false, children }) {
  const dialogRef = useRef(null)
  const titleId = useId() // a unique id, so screen readers announce the title

  // Open the dialog as soon as this component appears
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog.open) dialog.showModal()
  }, [])

  // Clicking the dark backdrop (outside the box) closes the dialog.
  // The box itself has no padding, so a click that lands on the <dialog> element = the backdrop.
  const handleBackdropClick = (event) => {
    if (event.target === dialogRef.current) onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      className={wide ? 'modal modal-wide' : 'modal'}
      onClose={onClose}
      onClick={handleBackdropClick}
      aria-labelledby={titleId}
    >
      <div className="modal-body">
        <h2 id={titleId} className="modal-title">
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  )
}

export default Modal
