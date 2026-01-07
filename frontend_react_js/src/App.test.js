import { render, screen } from "@testing-library/react";
import App from "./App";

test("renders converter controls with accessible labels", () => {
  render(<App />);

  expect(screen.getByLabelText(/amount/i)).toBeInTheDocument();
  expect(screen.getByLabelText(/^from$/i)).toBeInTheDocument();
  expect(screen.getByLabelText(/^to$/i)).toBeInTheDocument();

  expect(screen.getByRole("button", { name: /swap/i })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /convert/i })).toBeInTheDocument();
});
