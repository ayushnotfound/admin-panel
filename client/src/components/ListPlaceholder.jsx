// Shown INSTEAD of a list while its first page loads, or when that first load failed.
//   <ListPlaceholder loadingText="Loading users…" error={error} onRetry={reload} what="users" />
function ListPlaceholder({ loadingText, error, onRetry, what }) {
  return (
    <div className="card">
      <div className="list-message" role={error ? 'alert' : undefined}>
        {error ? (
          <>
            <p>
              Couldn't load the {what}: {error}
            </p>
            <button className="btn btn-small" onClick={onRetry}>
              Try again
            </button>
          </>
        ) : (
          <p>{loadingText}</p>
        )}
      </div>
    </div>
  )
}

export default ListPlaceholder
