declare module 'bcrypt' {
  function genSalt(rounds?: number): Promise<string>;
  function hash(
    data: string | Buffer,
    saltOrRounds: string | number,
  ): Promise<string>;
  function compare(data: string | Buffer, encrypted: string): Promise<boolean>;

  export { compare, genSalt, hash };
}
