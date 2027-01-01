import type { OfferingItem } from '../../shared/contracts'

export function SectionPicker({
  course,
  required,
  fixed,
}: {
  course: OfferingItem
  required: boolean
  fixed?: string | null
}) {
  if (fixed !== undefined)
    return (
      <small>
        {fixed ? 'Section ' + course.sections.find((s) => s.id === fixed)?.sectionCode : 'All sections'}
      </small>
    )
  return (
    <label>
      Audience
      <select
        name="sectionId"
        required={required}
        defaultValue={required && course.sections.length === 1 ? course.sections[0].id : ''}
      >
        <option value="" disabled={required}>
          {required ? 'Choose a section' : 'All sections'}
        </option>
        {course.sections.map((s) => (
          <option value={s.id} key={s.id}>
            Section {s.sectionCode}
          </option>
        ))}
      </select>
    </label>
  )
}
