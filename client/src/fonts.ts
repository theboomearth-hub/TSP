// Self-hosted so first paint does not wait on a third-party stylesheet. Only the Latin subsets
// are bundled (user testing counted ~25 font files; Latin-extended subsets were dropped). Each is
// split by unicode-range, so browsers download just what a page uses.
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/poppins/latin-400.css";
import "@fontsource/poppins/latin-500.css";
import "@fontsource/poppins/latin-600.css";
import "@fontsource/poppins/latin-700.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
