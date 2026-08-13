// The year is computed rather than hard-coded — a footer that reads 2026 in
// 2027 is the classic sign of an unmaintained product.
const YEAR = new Date().getFullYear();

export function Footer({ productName = 'CIF' }) {
  return (
    <footer className="app-footer">
      <span>
        © {YEAR} {productName}. All rights reserved.
      </span>
      <span className="muted">Communication Integration Framework</span>
    </footer>
  );
}
