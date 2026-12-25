// Milliseconds of processor time that this test file has used so far. Unlike the clock it does not count the time in which
// other programs work, so a limit on it also holds on a busy computer.
export const processorTime = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};
