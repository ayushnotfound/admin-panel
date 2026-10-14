import './FormField.css'

// A label + an input + an optional line underneath, with the same look in every form.
// The line shows the error if there is one, otherwise the hint:
//
//   <FormField label="Email" error={errors.email} hint="We never share it">
//     <input className="input" ... />
//   </FormField>
//
// Wrapping the input in <label> links them: clicking the text focuses the input,
// and screen readers read the label out loud.
function FormField({ label, error, hint, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {error ? <small className="field-error">{error}</small> : hint && <small className="field-hint">{hint}</small>}
    </label>
  )
}

export default FormField
