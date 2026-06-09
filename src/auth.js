export const auth = {
  saveSession({ token, username, role }, remember) {
    localStorage.setItem("token", token);
    localStorage.setItem("username", username); // always store for discussion attribution
    if (!remember) localStorage.removeItem("username_remembered");
    localStorage.setItem("role", role);
  },
  clear() {
    localStorage.removeItem("token");
    localStorage.removeItem("username");
    localStorage.removeItem("role");
  },
  getToken() { return localStorage.getItem("token"); },
  getRole() { return localStorage.getItem("role"); },
  getUsername() { return localStorage.getItem("username") || ""; },
  getRememberedUsername() { return localStorage.getItem("username") || ""; }
};
